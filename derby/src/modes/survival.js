// Last one standing: the player and five rivals on a base the dead are overrunning. The cars don't fight each other
// (the mode is `friendly`, so main.js drops any damage one car does to another and lets shots pass through cars):
// everyone is up against the horde, which comes in through the gates and over the walls in ever greater numbers,
// faster and hungrier, and breaks through the walls a minute and a half in. No second cars: a wrecked car is out.
// The player wrecked ends the round with their place and how long they lasted; the last car still running wins.
// The win card offers to keep going: the same round carries on with the player alone (the clock running on, the
// horde still growing and the scrap still coming) until they go down, and then a card with how long it all lasted.
// The longest anyone has lasted on each map is kept in the save (`save.survivalBest`, seconds by map id).
//
// The map can say where things happen (maps/base.js does): `starts` (six places to line up, the player's first),
// `gates` ({ out, entry }: where a group appears outside and the point inside it walks to first), `wallSpot()` (a
// place on top of the wall to climb over from, with `in`, the way into the base) and `breach(api)` (blow holes in the
// walls, and return the gaps as more gates). Without them the horde comes in from the middle of each edge.
import { makeHorde, HORDE } from '../zombies.js';
import { WX, WZ } from '../../../src/world.js';
import { SURVIVAL_LEVELS } from '../tuning.js';
import { makeDrops } from '../drops.js';
import { PARTS } from '../parts.js';

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t) % 60).padStart(2, '0')}`;

export const SURVIVAL = {
  rivals: 5,
  tiers: [0, 0, 1, 1, 2],     // the rivals' builds (parts.js rivalBuild): a mix, so some last longer than others (with
                              // main.js's cut to a rival's armour, AI.hp, so a starting car can outlast them)
  countdown: 3,               // seconds on the start line
  tough: 3.5,                 // every car's armour is this many times its build's: one car each, so they have to last
  inside: 24,                 // zombies already wandering the base when the round starts (away from the cars)
  // how many there are: the number on the base at once climbs all round, up to the peak (fewer on phones), and so
  // does how fast they come in. After the peak they keep getting faster and clawing harder, so the end always comes.
  cap: [42, 2.1],             // zombies on the base at once: at the start, and how many more each second
  peak: 480,                  // the most there can be at once (zombies.js keeps this many ready to draw) ...
  peakPhone: 270,             // ... and on a touch screen (both reached about three and a half and two minutes in)
  rate: [4.5, 0.24],          // zombies coming in a second: at the start, and how much faster each second
  group: [2, 6],              // how many come through a gate together: early on, and the most later
  speed: [1, 0.0035],         // their pace: at the start, and how much faster each second ...
  speedMax: 2,                // ... up to this (about 4:45 in: a long overtime gets harder through the claws, not by
                              // the dead outrunning the cars)
  dmg: [1, 0.006],            // how hard they claw: at the start, and how much harder each second
  breach: 90,                 // seconds in: the horde blows holes in the walls and pours in
  surge: 60,                  // zombies that pour in through the gaps at once
  runners: [0.25, 0.6, 0.002], // after the breach, this share of them run, rising each second to the most
  // scrap: each zombie the player kills pays as it goes (HORDE.scrap); at the end, the place and the time lasted
  place: [300, 160, 90, 50, 25, 0],
  perMinute: 40,
  patch: 1,                   // Keep going (after the win): the car's armour back up to at least this share of its most
                              // (all of it: alone against the whole horde the coached car lasted 32 s on full armour, 16 s on half)
  aimAt: 40,                  // the aim assist looks at this many of the nearest
};

export function makeSurvival(G) {
  const S = SURVIVAL, MAP = G.MAP;
  const near = { t: -1, list: [] };
  let drops = null;   // the supply drops (../drops.js), where the map lists places for them (MAP.drops)
  let horde = null, phase = 'wait', countT = 0, clock = 0, owed = 0, breached = false, out = null;
  // keeping going after the win: when it was won, the time paid for so far, the best before this round, the scrap then
  let overtime = false, wonAt = 0, paidT = 0, best0 = 0, scrap0 = 0, mineOver = false;
  const carsIn = () => (G.net ? G.net.players.length + G.net.bots : S.rivals + 1);
  const held = new Map();
  const fallen = [];   // the cars that have gone down, and when (the results' standings: a wreck is cleared away soon after)
  const bests = () => (G.save.survivalBest && typeof G.save.survivalBest === 'object' ? G.save.survivalBest : (G.save.survivalBest = {}));
  // the difficulty (the start card's buttons): the save's, or Normal. Online rounds are always Normal. Each level has its
  // own best time (Normal's under the map's id, as before the levels came in)
  const levels = () => (G.save.levels && typeof G.save.levels === 'object' ? G.save.levels : (G.save.levels = {}));
  const levelId = () => (SURVIVAL_LEVELS[levels().survival] ? levels().survival : 'normal');
  let LV = SURVIVAL_LEVELS[levelId()], lvId = levelId();
  const bestKey = () => (lvId === 'normal' ? MAP.id : `${MAP.id}-${lvId}`);
  const bestOf = () => +bests()[bestKey()] || 0;
  function keepBest() { if (clock > bestOf()) { bests()[bestKey()] = Math.floor(clock); G.keepSave(); } }
  // where the horde comes from
  const edge = [{ out: { x: WX / 2, z: -30 }, entry: { x: WX / 2, z: 30 } }, { out: { x: WX / 2, z: WZ + 30 }, entry: { x: WX / 2, z: WZ - 30 } }, { out: { x: -30, z: WZ / 2 }, entry: { x: 30, z: WZ / 2 } }, { out: { x: WX + 30, z: WZ / 2 }, entry: { x: WX - 30, z: WZ / 2 } }];
  let gates = (MAP.gates || edge).slice();
  const live = () => G.cars.filter((c) => !c.dead && !c.gone);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const capNow = () => (horde ? Math.min(horde.max, Math.round((S.cap[0] + S.cap[1] * clock) * LV.count)) : 0);

  // a rival's driving: it mows down the dead, picking ones ahead of it that aren't at another car (going for those
  // means hitting the car too) and, when it is hurt, ones out on their own rather than in a crowd. It shoots the ones
  // in its way or hanging on, and swerves to throw them off. It never goes after a car.
  function prey(c) {
    const hurt = c.hp < c.maxHp * 0.4;
    let best = null, bs = 1e9;
    for (const q of horde.all) {
      if (q.dead || (q.car && q.car !== c)) continue;
      const dx = q.x - c.x, dz = q.z - c.z, d = Math.hypot(dx, dz);
      if (d > 300 || G.cars.some((o) => o !== c && !o.dead && Math.abs(o.x - q.x) < 25 && Math.abs(o.z - q.z) < 25)) continue;
      const off = Math.abs(Math.atan2(Math.sin(Math.atan2(dx, dz) - c.yaw), Math.cos(Math.atan2(dx, dz) - c.yaw)));
      let s = d * (1 + off * 0.6);
      if (s >= bs) continue;   // (the crowd only makes it worse)
      if (hurt) { let n = 0; for (const o of horde.all) if (Math.abs(o.x - q.x) < 14 && Math.abs(o.z - q.z) < 14) n++; s *= 1 + n * 0.5; }
      if (s < bs) { bs = s; best = q; }
    }
    return best;
  }
  function coach(c) {
    const d = c.driver, think = d.think, b = d.brain, wob = Math.random() * 6;
    // what it drives at: a stand-in that follows one zombie (the driver wants something with a position and a speed)
    const mark = { x: c.x, z: c.z, vx: 0, vz: 0, dead: false, name: 'the horde' };
    const mines = c.guns.some((g) => g.g.mine);
    let q0 = null, pickT = 0;
    d.think = (dt, all, player) => {
      if (c.dead) return;
      if (phase === 'count' || phase === 'wait') { c.throttle = 0; c.steer = 0; c.brake = 1; c.fire = [false, false]; b.chkT = 0; return; }
      if ((pickT -= dt) <= 0 || !q0 || q0.dead || (q0.car && q0.car !== c)) { q0 = prey(c); pickT = 1; }
      // a supply drop near enough is worth leaving the dead for (a repair kit from further off when it is hurt)
      const crate = drops && drops.nearest(c, c.hp < c.maxHp * 0.5 ? 260 : 150);
      if (crate && !(crate.kind === 'repair' && c.hp > c.maxHp * 0.9)) { mark.x = crate.x; mark.z = crate.z; mark.vx = mark.vz = 0; }
      else if (q0) { mark.x = q0.x; mark.z = q0.z; mark.vx = q0.vx; mark.vz = q0.vz; }
      else { mark.x = WX / 2 + Math.sin(G.game.time * 0.2 + wob) * 120; mark.z = WZ / 2 + Math.cos(G.game.time * 0.2 + wob) * 90; mark.vx = mark.vz = 0; }   // none about: a lap of the base
      b.target = mark; b.pickT = 1;
      think(dt, all, player);
      const n = horde.clingers(c);
      if (n >= 2 && c.speed > 25) { c.drift = true; c.steer = Math.sin(G.game.time * 4 + wob) > 0 ? 1 : -1; c.throttle = 1; c.brake = 0; }
      const q = horde.nearest(c, 70, 0.9, c.yaw, true) || (n ? horde.nearest(c, 16, 0, c.yaw, true) : null);
      if (q) { c.aim.set(q.x, 3, q.z); c.fire = [c.onTarget(0.3), mines ? false : c.fire[1]]; }
      else if (mines) c.fire = [c.fire[0], false];
    };
  }

  // in they come: a few through a gate, or one over the wall. Returns how many.
  function spawn() {
    const runs = breached ? Math.min(S.runners[1], S.runners[0] + (clock - S.breach * LV.breach) * S.runners[2]) : 0;
    const runner = () => (Math.random() < runs ? HORDE.runner * (0.9 + Math.random() * 0.2) : undefined);
    if (MAP.wallSpot && Math.random() < 0.35) { const w = MAP.wallSpot(); return horde.spawn(w.x, w.z, { drop: true, in: w.in, speed: runner() }) ? 1 : 0; }
    const g = pick(gates), n = Math.round(S.group[0] + Math.random() * 2 + Math.min(1, clock / 120) * (S.group[1] - S.group[0] - 2));
    let k = 0;
    for (let i = 0; i < n; i++) if (horde.spawn(g.out.x + (Math.random() - 0.5) * 22, g.out.z + (Math.random() - 0.5) * 22, { entry: g.entry, speed: runner(), yaw: Math.atan2(g.entry.x - g.out.x, g.entry.z - g.out.z) })) k++;
    return k;
  }
  // one already inside: somewhere open on the route grid, well away from every car
  function lurker() {
    const nav = MAP.nav; if (!nav) return;
    for (let i = 0; i < 40; i++) {
      const x = 24 + Math.random() * (WX - 48), z = 24 + Math.random() * (WZ - 48);
      if (nav.blocked[nav.cellOf(x, z)] || G.cars.some((c) => Math.hypot(c.x - x, c.z - z) < 70)) continue;
      horde.spawn(x, z, { yaw: Math.random() * 6.28 }); return;
    }
  }
  function breakThrough() {
    breached = true;
    G.banner('The horde breaks through', 'The walls are down. Keep moving.');
    G.sound('alarm', 1); G.sfx.play('bigboom', 0.9);
    if (MAP.breach) gates = gates.concat(MAP.breach(G) || []);
    for (let i = 0; i < (horde.puppet ? 0 : S.surge); i++) { const g = pick(gates); horde.spawn(g.out.x + (Math.random() - 0.5) * 20, g.out.z + (Math.random() - 0.5) * 20, { entry: g.entry, speed: Math.random() < S.runners[0] ? HORDE.runner : undefined }); }
  }
  // how this round's time stands against the best before it (the first round here sets one)
  const bestLine = (beat) => (!best0 ? `Your best to beat: ${clockText(clock)}` : beat ? `New best time! (the old one was ${clockText(best0)})` : `Best: ${clockText(best0)} (${clockText(best0 - clock)} short)`);
  // the round is over: a card with how it went. A win holds the round (the clock stops, the dead stop clawing) and
  // offers to keep going
  // the standings for the results: who is still out there, then everyone in the order they went down (the latest
  // first). A car still running when the player goes down has no place yet.
  function standings(top) {
    const carName = (c) => (PARTS.body[c.load && c.load.body] || {}).name || '';
    const list = G.cars.filter((c) => !c.gone && !c.dead && c !== G.player && (c.rival || c.remote)).map((c) => ({ name: c.name, car: carName(c), up: true, t: Infinity }));
    for (const f of fallen) list.push({ name: f.name, car: f.car, t: f.t });
    if (G.player) list.push({ name: 'You', car: carName(G.player), me: true, t: top ? Infinity : clock });
    list.sort((a, b) => b.t - a.t || (a.me ? -1 : b.me ? 1 : 0));
    // (one car still running, with the player down: that one is the last car standing, so it is 1st)
    const ups = list.filter((r) => r.up).length;
    return list.map((r) => ({
      pos: r.up ? (ups === 1 ? 1 : '–') : list.filter((o) => o.t > r.t + 0.05).length + 1, name: r.name, me: !!r.me, car: r.car,
      value: r.me ? clockText(clock) : r.up ? 'Still driving' : clockText(r.t), out: !!r.up,
    }));
  }
  function finish(won) {
    if (phase === 'done' || phase === 'won' || mineOver) return;
    if (overtime) { finishOvertime(); return; }
    // online: the round goes on for the others (and the host's device runs the horde), so it is only over here
    if (G.net) mineOver = true; else { phase = won ? 'won' : 'done'; horde.active = false; }
    // (the player and the last rival can go down in the same moment: they share first)
    const place = won ? 1 : live().filter((c) => c !== G.player).length + 1, total = carsIn(), tie = !won && place === 1;
    const bonus = Math.round((S.place[place - 1] || 0) * LV.prize), timeScrap = Math.round(clock / 60 * S.perMinute * LV.prize);
    const beat = clock > best0; keepBest();
    const lines = [
      `${tie ? 'Shared 1st' : ORD[place - 1]} of ${total}`,
      `Survived ${clockText(clock)} (+${timeScrap} scrap)`,
      `Zombies killed: ${horde.byPlayer} (+${horde.byPlayer * HORDE.scrap} scrap)`,
      bestLine(beat),
    ];
    out = { won, place, time: clock, zombies: horde.byPlayer, bonus, timeScrap, best: beat };
    wonAt = paidT = clock;
    const sheet = {
      kicker: `${G.MAP.name || 'Zombie Survival'} · results`, badge: tie ? '1st' : ORD[place - 1], sub: `${tie ? 'Shared 1st' : ORD[place - 1]} of ${total}`,
      cols: ['Pos', 'Driver', 'Car', 'Lasted'], rows: standings(won),
      stats: [
        ['Survived', clockText(clock), !best0 ? 'Your time to beat' : beat ? 'New best time!' : `Best ${clockText(best0)}`],
        ['Zombies killed', String(horde.byPlayer)],
        ['Difficulty', LV.name],
      ],
      pay: [[`${tie ? 'Shared 1st' : ORD[place - 1]} place`, bonus], ['Time survived', timeScrap], [`Zombies × ${horde.byPlayer}`, horde.byPlayer * HORDE.scrap]],
    };
    G.over(won ? 'Last car standing!' : tie ? 'Out together' : 'Wrecked', lines, bonus + timeScrap, won && !G.net ? { label: 'Keep going', go: keepGoing } : null, sheet);
  }
  // the win card's Keep going: the same round again, with the player the only car on the base
  function keepGoing() {
    if (phase !== 'won') return;
    overtime = true; phase = 'run'; horde.active = true;
    const p = G.player;
    if (!p || p.dead) { finish(false); return; }   // (went down with the last rival)
    const patched = p.hp < p.maxHp * S.patch; if (patched) p.hp = Math.round(p.maxHp * S.patch);
    G.banner('Keep going!', patched ? 'Patched up. The dead keep coming.' : 'The dead keep coming. How long can you last?');
    G.sfx.play('ui_go', 1);
  }
  // down at last after keeping going: the whole round, and the rest of the time's scrap
  function finishOvertime() {
    phase = 'done'; horde.active = false;
    const rest = Math.max(0, Math.round((clock - paidT) / 60 * S.perMinute * LV.prize)), beat = clock > best0;
    keepBest();
    const scrap = Math.round(G.game.scrap + rest - scrap0);
    const lines = [
      `Last car standing, then ${clockText(clock - wonAt)} more`,
      `Survived ${clockText(clock)} in all`,
      `Zombies killed: ${horde.byPlayer}`,
      `Scrap this round: ${scrap}`,
      beat && best0 ? `Old best: ${clockText(best0)}` : bestLine(beat),
    ];
    out = { won: true, place: 1, time: clock, overtime: clock - wonAt, zombies: horde.byPlayer, scrap, best: beat, bestWas: best0 };
    const sheet = {
      kicker: `${G.MAP.name || 'Zombie Survival'} · results`, badge: '1st', sub: `Last car standing, then ${clockText(clock - wonAt)} more`,
      cols: ['Pos', 'Driver', 'Car', 'Lasted'], rows: standings(true),
      stats: [
        ['Survived', clockText(clock), beat && best0 ? `New best! Was ${clockText(best0)}` : beat ? 'Your time to beat' : `Best ${clockText(best0)}`],
        ['Zombies killed', String(horde.byPlayer)],
        ['On your own', clockText(clock - wonAt)],
        ['Difficulty', LV.name],
      ],
      pay: [[`Zombies × ${horde.byPlayer}`, horde.byPlayer * HORDE.scrap]], rest: 'Time, place and hits',
    };
    G.over(beat && best0 ? 'New best time!' : 'Overrun', lines, rest, null, sheet);
  }

  return {
    go: 'Survive',
    get tip() { lvId = levelId(); LV = SURVIVAL_LEVELS[lvId]; const b = bestOf(); return [LV.note, b ? `Your best here${lvId === 'normal' ? '' : ' on ' + LV.name}: ${clockText(b)}.` : ''].filter(Boolean).join(' '); },
    get note() { lvId = levelId(); LV = SURVIVAL_LEVELS[lvId]; const b = bestOf(); return (MAP.story || 'The dead are overrunning the base and there are more every minute.') + ' One car, no second chances: outlast everyone.' + (LV.note ? ' ' + LV.note : '') + (b ? ` Your best here${lvId === 'normal' ? '' : ' on ' + LV.name}: ${clockText(b)}.` : ''); },
    levels: {
      list: Object.entries(SURVIVAL_LEVELS).map(([id, L]) => [id, L.name]),
      get: levelId,
      set(id) { if (!SURVIVAL_LEVELS[id]) return; levels().survival = id; G.keepSave(); },
    },
    friendly: true,   // main.js: cars can't hurt each other, and shots go through them
    get horde() { return horde; }, get phase() { return phase; }, get clock() { return clock; }, get result() { return out; }, get breached() { return breached; },
    get cap() { return capNow(); }, get overtime() { return overtime; }, get best() { return bestOf(); },
    coach,   // (tests drive the player's car with it)
    start() {
      // online (net.js): the host's device runs the horde and the bots; the others show its horde as a puppet, and tell
      // the host's device nothing about it (the same shots fly there). A zombie a player kills is paid on their device.
      const net = G.net;
      lvId = net ? 'normal' : levelId(); LV = SURVIVAL_LEVELS[lvId];
      horde = makeHorde(G, { max: G.TOUCH() && !(net && net.host) ? S.peakPhone : S.peak, puppet: !!(net && !net.host), onKill: (z, by) => { if (net && by && by.remote) net.zkill(by); } });
      G.extras.push(horde);
      if (MAP.drops && MAP.drops.length) drops = makeDrops(G);
      best0 = bestOf(); scrap0 = G.game.scrap; fallen.length = 0;
      const starts = MAP.starts || [];
      const tiers = S.tiers.slice().sort(() => Math.random() - 0.5);
      const humans = net ? net.players.length : 1, rivals = net ? (net.host ? net.bots : 0) : S.rivals;
      // (a player who came late into a bot's seat starts where the bot was)
      if (net && G.player && (net.spawn || starts[net.slot])) { const a = net.spawn || starts[net.slot], p = G.player; p.x = a.x; p.z = a.z; p.yaw = p.gunYaw = a.yaw ?? Math.atan2(WX / 2 - a.x, WZ / 2 - a.z); }
      for (let i = 0; i < rivals; i++) {
        const at = starts[i + humans] || MAP.spawnPoint(G.player, live());
        const c = G.addRival(tiers[i % tiers.length], { x: at.x, z: at.z, yaw: at.yaw ?? Math.atan2(WX / 2 - at.x, WZ / 2 - at.z) });
        coach(c);
      }
      for (const c of G.cars) { if (c.remote) continue; c.maxHp = c.hp = Math.round(c.maxHp * S.tough); held.set(c, { x: c.x, z: c.z, yaw: c.yaw }); }
      phase = 'count'; countT = S.countdown;
      // online, a page that came late (or reloaded) is straight into the round, its clock where everyone else's is
      const late = net && net.lateBy > 0 ? net.lateBy : 0;
      if (late > S.countdown) { phase = 'run'; clock = late - S.countdown; held.clear(); G.banner('Survive!', 'The others are already out there'); return; }
      countT -= late;
      G.banner(String(Math.ceil(countT)), 'Outlast them all'); G.sfx.play('ui_tab', 0.9);
    },
    step(dt) {
      if (!horde) return;
      if (phase === 'count') {
        // everyone waits on the line, engines running, guns quiet
        for (const c of G.cars) { const h = held.get(c); if (!h) continue; c.x = h.x; c.z = h.z; c.yaw = h.yaw; c.vx = c.vz = 0; c.yawRate = 0; for (const g of c.guns) { g.t = Math.max(g.t, 0.15); g.left = 0; } }
        const was = Math.ceil(countT); countT -= dt; const now = Math.ceil(countT);
        if (now !== was && now > 0) { G.banner(String(now), 'Outlast them all'); G.sfx.play('ui_tab', 0.9); }
        if (countT <= 0) { phase = 'run'; G.banner('Survive!', 'The dead are at the gates'); G.sfx.play('ui_go', 1); if (!horde.puppet) { for (let i = 0; i < 4; i++) spawn(); for (let i = 0; i < S.inside; i++) lurker(); } }
        horde.step(dt);
        return;
      }
      if (phase === 'run') {
        clock += dt;
        horde.strength.speed = Math.min(S.speedMax, (S.speed[0] + S.speed[1] * clock) * LV.speed);
        horde.strength.dmg = (S.dmg[0] + S.dmg[1] * clock) * LV.dmg;
        // kept going after the win: each whole minute more pays as it passes (the rest when it ends)
        if (overtime && clock - paidT >= 60) { paidT += 60; const pm = Math.round(S.perMinute * LV.prize); G.game.scrap += pm; G.toast('Another minute', `+${pm} scrap`); keepBest(); }
        if (!breached && clock >= S.breach * LV.breach) breakThrough();
        if (drops) drops.step(clock);
        if (horde.puppet) owed = 0;   // (the host's device brings them in)
        owed += horde.puppet ? 0 : (S.rate[0] + S.rate[1] * clock) * LV.rate * dt;
        const cap = capNow();
        while (owed >= 1 && horde.all.length < cap) owed -= Math.max(1, spawn());
        owed = Math.min(owed, 18);
        // the arc coils: main.js's arc only zaps cars, so here they zap the nearest of the dead (no aiming needed)
        for (const c of G.cars) {
          if (c.dead || c.gone) continue;
          for (const g of c.guns) if (g.g.arc && g.t <= 0 && horde.zap(c, g.g.range, g.g.dmg * (c.rival ? HORDE.rivalGun : 1))) g.t = g.g.reload;
        }
      }
      horde.step(dt);
    },
    wrecked(c) {
      if (horde && c !== G.player && !fallen.some((f) => f.c === c)) fallen.push({ c, name: c.name, car: (PARTS.body[c.load && c.load.body] || {}).name || '', t: clock });
      if (!horde || c === G.player) return;
      const n = live().length, win = phase === 'run' && !overtime && !mineOver && G.player && !G.player.dead && n === 1 && live()[0] === G.player;
      G.toast(`The dead got ${c.name}`, win ? 'You are the last car standing' : `${n} car${n === 1 ? '' : 's'} left`);
      if (win) finish(true);
    },
    playerDown() { if (horde && phase !== 'won') finish(false); },   // (on the win card, Keep going ends it)
    hud() {
      const b = best0 || (phase === 'wait' ? bestOf() : 0), was = b ? ` · best ${clockText(b)}` : '';
      if (phase === 'wait') return ['Last car standing', `${carsIn()} cars on the base${was}`];
      if (phase === 'count') return ['Get ready', `${carsIn()} cars on the base${was}`];
      if (overtime) return [`Last car standing · ${clockText(clock)}`, !b ? 'A new best' : clock > b ? `Best ${clockText(b)} · beaten` : `Best ${clockText(b)}`, ['Zombies', horde.byPlayer]];
      const n = live().length;
      return [n === 1 ? '1 car left' : `${n} cars left`, `Survived ${clockText(clock)}${was}`, ['Zombies', horde.byPlayer]];
    },
    garageOK: () => false,
    // online: a bot taken over when the host left drives here from now on
    adopt(c) { if (!c.dead) { c.driver = G.makeDriver(c); coach(c); } },
    radar(R, s, ox, oy) { if (horde) horde.radar(R, s, ox, oy); if (drops) drops.radar(R, s, ox, oy); },
    // what the aim assist (and a phone's auto-aim) picks from: the dead, never the other cars. Only the nearest few
    // dozen to the player (main.js checks each for a clear line, and there can be hundreds)
    targets() {
      if (!horde) return [];
      const p = G.player, t = G.game.time;
      if (near.t === t) return near.list;
      near.t = t; near.list.length = 0;
      if (!p) return near.list;
      for (const q of horde.all) { const d = Math.abs(q.x - p.x) + Math.abs(q.z - p.z); if (!q.dead && d < 320) { q._nd = d; near.list.push(q); } }
      if (near.list.length > S.aimAt) { near.list.sort((a, b) => a._nd - b._nd); near.list.length = S.aimAt; }
      return near.list;
    },
  };
}
