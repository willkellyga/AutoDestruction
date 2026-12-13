#!/usr/bin/env node
// Load test for the online server (derby/server): many pretend players, no browsers, each doing what a game page does on
// the wire (derby/src/net.js): a lobby connection that asks for quick play or makes / joins a friends' room, then a game
// connection for the round: hello, ready after a pretend map load, 15 state messages a second (the host's with its bots,
// and the bot list and scores once a second), the host's zombie packs to each guest in survival, a ping every 2 s, the
// odd wreck, and a page now and then that reloads mid-round (the seat hold). When a round ends each one goes again.
//   node derby/tools/loadtest.mjs --url ws://localhost:8080/ws --players 120 --secs 300
//   node derby/tools/loadtest.mjs --url wss://auto-destruction.fly.dev/ws --players 200 --ramp 60 --secs 600 --procs 4
// Options: --players N (default 60)  --secs S how long (300)  --ramp S to bring them all in (30)  --round S for a race or
// survival round (90; the arena runs on its own clock, --arena S, 120)  --friends F share in friends' rooms (0.3)
// --modes arena,race,base  --reload P chance a page reloads in a round (0.05)  --procs K worker processes (1)
// --json FILE to write the summary  --stats URL the server's /stats (made from --url when left out)
// What it measures: how long hello -> go, ready -> begin take; the server's ping time; relay time (sent -> a player in the
// same round has it, the same clock: one machine); state messages lost (each sender numbers its own); refusals (busy,
// full, wrong key), connections that failed or dropped; and the server's own /stats (memory, messages a second).
// Pretend players are named "Load NNN" so they stand out in the event log.
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = arg('url', 'ws://localhost:8080/ws');
const PLAYERS = +arg('players', 60), SECS = +arg('secs', 300), RAMP = +arg('ramp', 30), ROUND = +arg('round', 90), ARENA = +arg('arena', 120);
const FRIENDS = +arg('friends', 0.3), MODES = arg('modes', 'arena,race,base').split(','), RELOAD = +arg('reload', 0.05), PROCS = +arg('procs', 1);
const STATS = arg('stats', URL_.replace(/^ws/, 'http').replace(/\/ws$/, '/stats'));
const SHARD = +(process.env.LT_SHARD || 0), TAG = process.env.LT_TAG || Math.random().toString(36).slice(2, 6);
const now = () => performance.timeOrigin + performance.now();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const CARS = { arena: 8, race: 6, base: 6 };

// ---- what each process counts ----
const M = { hellos: 0, gos: 0, rounds: 0, begins: 0, ends: 0, reloads: 0, welcomes: 0, noround: 0, busy: 0, full: 0, nosuch: 0, wrongKey: 0, connFail: 0, dropped: 0,
  goMs: [], beginMs: [], rtt: [], relay: [], sent: 0, got: 0, lost: 0, bytesIn: 0, bytesOut: 0, open: 0, playing: 0, errors: [] };
const err = (t) => { if (M.errors.length < 30) M.errors.push(new Date().toISOString().slice(11, 19) + ' ' + t); };

function connect(onMsg, onClose) {
  return new Promise((resolve) => {
    let ws, opened = false;
    try { ws = new WebSocket(URL_); } catch (e) { M.connFail++; err('connect: ' + e.message); resolve(null); return; }
    const t = setTimeout(() => { if (!opened) { M.connFail++; err('connect timed out'); try { ws.close(); } catch (e) { /* */ } resolve(null); } }, 15000);
    ws.onopen = () => { opened = true; clearTimeout(t); M.open++; resolve(ws); };
    ws.onerror = () => { if (!opened) { clearTimeout(t); M.connFail++; err('connect failed'); resolve(null); } };
    ws.onmessage = (e) => { M.bytesIn += e.data.length; let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMsg(m); };
    ws.onclose = (e) => { if (opened) { M.open--; onClose && onClose(e); } };
  });
}
const sendOn = (ws, m) => { if (ws && ws.readyState === 1) { const s = JSON.stringify(m); M.bytesOut += s.length; ws.send(s); return true; } return false; };
const r1 = (v) => Math.round(v * 10) / 10;

// a friends' room being got together: the host's code, and how many have come
const groups = new Map();

class Player {
  constructor(n) {
    this.n = n; this.id = 'lt' + TAG + SHARD + 'p' + n; this.key = 'k' + Math.random().toString(36).slice(2, 12); this.name = 'Load ' + String(SHARD * 1000 + n).padStart(3, '0');
    this.seq = 0; this.x = rnd(-80, 80); this.z = rnd(-80, 80); this.yaw = rnd(0, 6.28); this.until = 0;
  }
  async run(stopAt) {
    while (now() < stopAt) {
      try { await this.oneRound(stopAt); } catch (e) { err(this.name + ': ' + e.message); }
      await wait(rnd(500, 3000));   // the results card, then Play again
    }
  }
  // the lobby: quick play, or a friends' room (made, or joined by its code)
  async lobby(mode) {
    const friends = Math.random() < FRIENDS;
    let go = null, code = null, lobbyN = 0, done;
    const got = new Promise((r) => { done = r; });
    const t0 = now();
    const ws = await connect((m) => {
      if (m.t === 'go') { go = m; done(); }
      else if (m.t === 'busy') { M.busy++; err(this.name + ': busy'); done(); }
      else if (m.t === 'full') { M.full++; done(); }
      else if (m.t === 'nosuch') { M.nosuch++; done(); }
      else if (m.t === 'lobby') { code = m.room.code; lobbyN = m.players.length; }
    }, (e) => { if (!go) { if (e && e.code !== 1000 && e.code !== 1005) err(this.name + ': lobby closed ' + e.code); done(); } });
    if (!ws) return null;
    M.hellos++;
    if (!friends) {
      sendOn(ws, { t: 'hello', where: 'lobby', id: this.id, key: this.key, name: this.name, touch: Math.random() < 0.5, room: 'quick:' + mode });
    } else {
      // join a group that is gathering for this mode, or start one (the host): 2 to 5 friends
      let g = [...groups.values()].find((x) => x.mode === mode && x.code && x.n < x.want && !x.started);
      if (g) { g.n++; sendOn(ws, { t: 'hello', where: 'lobby', id: this.id, key: this.key, name: this.name, touch: false, room: g.code }); }
      else {
        g = { mode, code: null, n: 1, want: 2 + Math.floor(Math.random() * 4), started: false }; groups.set(this.id, g);
        sendOn(ws, { t: 'hello', where: 'lobby', id: this.id, key: this.key, name: this.name, touch: false, room: 'new:' + mode });
        for (let i = 0; i < 100 && !code; i++) await wait(50);
        if (!code) { err(this.name + ': no friends room'); groups.delete(this.id); ws.close(); return null; }
        g.code = code;
        const by = now() + 12000;   // wait up to 12 s for the friends, then start with whoever came
        while (now() < by && lobbyN < g.want) await wait(200);
        g.started = true; groups.delete(this.id);
        sendOn(ws, { t: 'start' });
      }
    }
    await Promise.race([got, wait(40000)]);
    if (go) { M.gos++; M.goMs.push(now() - t0); } else if (!M.busy) err(this.name + ': no go in 40 s (' + (friends ? 'friends' : 'quick') + ' ' + mode + ')');
    try { ws.close(1000); } catch (e) { /* */ }   // the page goes to the round's address
    return go;
  }
  async oneRound(stopAt) {
    const mode = pick(MODES);
    const go = await this.lobby(mode);
    if (!go) { await wait(3000); return; }
    M.rounds++;
    await this.game(go, true, stopAt);
  }
  // a game page on the round: comes back here after a pretend reload
  async game(go, fresh, stopAt) {
    const me = this, R = { host: go.host, ids: [], begun: false, over: false, readyAt: 0, last: new Map(), bots: go.bots, myCars: 1 };
    const brawl = go.map === 'arena', horde = go.map === 'base' || go.map === 'fair';
    let ws, tick = null, pingT = null, endT = null, reloadT = null, resolveDone;
    const done = new Promise((r) => { resolveDone = r; });
    const finish = () => { if (R.over) return; R.over = true; clearInterval(tick); clearInterval(pingT); clearTimeout(endT); clearTimeout(reloadT); try { ws.close(1001); } catch (e) { /* */ } resolveDone(); };
    const onMsg = (m) => {
      switch (m.t) {
        case 'welcome': M.welcomes++; R.host = m.host; R.ids = m.players.map((p) => p.id); R.bots = m.bots;
          if (m.begun >= 0) { R.begun = true; }
          // the map takes a while to build (a phone: longer), then ready
          setTimeout(() => sendOn(ws, { t: 'ready', len: brawl ? ARENA : undefined }), fresh ? rnd(800, 4000) : 300);
          R.readyAt = now() + 4000; break;
        case 'noround': M.noround++; finish(); break;
        case 'add': R.ids.push(m.id); R.bots = m.bots; break;
        case 'seat': R.ids.push(m.id); break;
        case 'begin': if (!R.begun) { R.begun = true; M.begins++; if (m.players) R.ids = m.players.map((p) => p.id); if (m.host) R.host = m.host; M.beginMs.push(Math.max(0, now() - (R.readyAt - 4000))); startPlaying(); }
          if (m.in === 0 && !tick) startPlaying(); break;
        case 'host': R.host = m.now; break;
        case 'pong': M.rtt.push(now() - m.c); break;
        case 'end': M.ends++; finish(); break;
        case 's': {
          M.got++;
          if (m.ts) M.relay.push(now() - m.ts);
          if (m.q !== undefined) { const prev = R.last.get(m.from); if (prev !== undefined && m.q > prev + 1) M.lost += m.q - prev - 1; R.last.set(m.from, m.q); }
          break;
        }
      }
    };
    const startPlaying = () => {
      if (tick || R.over) return;
      M.playing++;
      let k = 0, z = 0;
      tick = setInterval(() => {
        const host = R.host === me.id;
        me.x += Math.cos(me.yaw) * 2; me.z += Math.sin(me.yaw) * 2; me.yaw += rnd(-0.2, 0.2);
        const car = (id, x, z) => [id, r1(x), r1(z), 0.4, r1(me.yaw), r1(rnd(-30, 30)), r1(rnd(-30, 30)), r1(x + 5), 1.2, r1(z + 5), 1, r1(rnd(10, 100)), 100, 0, 0.12, 1, 0, 0.05, 0];
        const c = [car(me.id + ':0', me.x, me.z)];
        if (host) for (let b = 0; b < R.bots; b++) c.push(car(me.id + ':b' + b, me.x + b * 3, me.z - b * 3));
        const msg = { t: 's', c, q: me.seq++, ts: now() };
        if (++k % 15 === 0) { msg.k = { s: Math.round(rnd(0, 900)), w: Math.floor(rnd(0, 6)) }; if (host && R.bots) msg.b = Array.from({ length: R.bots }, (_, b) => ({ seat: 'b' + b, name: 'Bot ' + b, load: { car: 'truck', gun: 'mg' }, x: r1(me.x + b * 3), z: r1(me.z), yaw: 0.3, hp: 80, maxHp: 120, dead: false })); }
        if (sendOn(ws, msg)) M.sent++;
        if (k % 150 === 7) sendOn(ws, { t: 'w', id: me.id + ':b0', by: me.id + ':0' });   // the odd wreck
        // the host's horde, to each guest about 6.7 times a second: about 40 of the dead near them, 10 numbers each
        if (host && horde && ++z % 2 === 0) for (const id of R.ids) if (id !== me.id) {
          const Z = []; for (let i = 0; i < 40; i++) Z.push(i, r1(me.x + rnd(-60, 60)), r1(me.z + rnd(-60, 60)), 1.57, 0, 0, 0, -1, 0, 0);
          sendOn(ws, { t: 'z', to: id, cars: [], z: Z, cl: [], n: 120, d: [] });
        }
      }, 1000 / 15);
      pingT = setInterval(() => sendOn(ws, { t: 'ping', c: now() }), 2000);
      // the host ends a race or a survival round (the arena: the server's clock ends it)
      if (!brawl) endT = setTimeout(() => { if (R.host === me.id) { sendOn(ws, { t: 'end', ranks: R.ids }); M.ends++; finish(); } }, ROUND * 1000 * rnd(0.85, 1.15));
      // safety: nobody ends it (a host gone for good, a lost message): go on after a while
      setTimeout(finish, (brawl ? ARENA + 40 : ROUND * 1.3 + 60) * 1000);
      // a page that dies and loads again mid-round (Monster Mayhem's iPads): its seat is kept
      if (Math.random() < RELOAD) reloadT = setTimeout(() => { if (R.over) return; M.reloads++; R.over = true; clearInterval(tick); clearInterval(pingT); clearTimeout(endT); M.playing--; try { ws.close(); } catch (e) { /* */ }
        setTimeout(() => { me.game(go, true, stopAt).then(resolveDone); }, rnd(1500, 5000)); }, rnd(10, 40) * 1000);
    };
    ws = await connect(onMsg, (e) => { if (!R.over) { M.dropped++; err(me.name + ': game connection dropped ' + (e && e.code)); finish(); } });
    if (!ws) return;
    sendOn(ws, { t: 'hello', where: 'game', id: me.id, key: me.key, name: me.name, round: go.round, fresh });
    // never past the end of the test by much
    const hard = setTimeout(finish, Math.max(5000, stopAt - now() + 20000));
    await done; clearTimeout(hard);
    if (tick) M.playing = Math.max(0, M.playing - 1);
  }
}

const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
const summary = (m) => ({ ...m, goMs: undefined, beginMs: undefined, rtt: undefined, relay: undefined,
  go: { p50: pct(m.goMs, 0.5), p95: pct(m.goMs, 0.95), max: pct(m.goMs, 1) }, begin: { p50: pct(m.beginMs, 0.5), p95: pct(m.beginMs, 0.95) },
  ping: { n: m.rtt.length, p50: pct(m.rtt, 0.5), p95: pct(m.rtt, 0.95), p99: pct(m.rtt, 0.99), max: pct(m.rtt, 1) },
  relayMs: { n: m.relay.length, p50: pct(m.relay, 0.5), p95: pct(m.relay, 0.95), p99: pct(m.relay, 0.99), max: pct(m.relay, 1) } });

// ---- a worker process: its share of the players, sends what it counted to the main one every 5 s ----
if (process.env.LT_SHARD !== undefined) {
  const n = +process.env.LT_N, stopAt = now() + SECS * 1000;
  for (let i = 0; i < n; i++) { const p = new Player(i); setTimeout(() => p.run(stopAt), (RAMP * 1000 * i) / Math.max(1, n)); }
  setInterval(() => { process.send({ ...M }); for (const k of ['goMs', 'beginMs', 'rtt', 'relay', 'errors']) M[k] = []; }, 5000);
  setTimeout(() => { process.send({ ...M, final: true }); setTimeout(() => process.exit(0), 300); }, SECS * 1000 + 25000);
} else {
  // ---- the main process: starts the workers, adds up, prints a line every 10 s with the server's /stats ----
  const all = { hellos: 0, gos: 0, rounds: 0, begins: 0, ends: 0, reloads: 0, welcomes: 0, noround: 0, busy: 0, full: 0, nosuch: 0, wrongKey: 0, connFail: 0, dropped: 0, sent: 0, got: 0, lost: 0, bytesIn: 0, bytesOut: 0,
    goMs: [], beginMs: [], rtt: [], relay: [], errors: [] };
  const live = new Map(), win = { rtt: [], relay: [] }, stats = [];
  let finals = 0;
  console.log(`Load test: ${PLAYERS} players in ${PROCS} process(es), ${SECS} s (ramp ${RAMP} s), modes ${MODES.join(',')}, friends ${FRIENDS}, reload ${RELOAD}\n  ${URL_}`);
  const me = fileURLToPath(import.meta.url);
  for (let s = 0; s < PROCS; s++) {
    const n = Math.floor(PLAYERS / PROCS) + (s < PLAYERS % PROCS ? 1 : 0);
    const w = fork(me, process.argv.slice(2), { env: { ...process.env, LT_SHARD: String(s), LT_N: String(n), LT_TAG: TAG } });
    w.on('message', (m) => {
      live.set(s, { open: m.open, playing: m.playing });
      for (const k of Object.keys(all)) {
        if (Array.isArray(all[k])) { all[k].push(...m[k]); if (win[k]) win[k].push(...m[k]); }
        else if (typeof m[k] === 'number') { if (!live.has('c' + s + k)) live.set('c' + s + k, 0); all[k] += m[k] - live.get('c' + s + k); live.set('c' + s + k, m[k]); }
      }
      if (m.final) { w.final = true; if (++finals === PROCS) end(); }
    });
    w.on('exit', (code) => { if (!w.final) { all.errors.push('worker ' + s + ' stopped (' + code + ')'); w.final = true; if (++finals === PROCS) end(); } });
  }
  const t0 = Date.now();
  const show = setInterval(async () => {
    let st = null; try { const r = await fetch(STATS, { signal: AbortSignal.timeout(5000) }); st = await r.json(); stats.push({ t: Math.round((Date.now() - t0) / 1000), ...st }); } catch (e) { st = { err: e.message }; }
    let open = 0, playing = 0; for (const [k, v] of live) if (typeof k === 'number') { open += v.open; playing += v.playing; }
    console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} s  open ${open}  playing ${playing}  rounds ${all.rounds}  ping p50/p95 ${pct(win.rtt, 0.5)}/${pct(win.rtt, 0.95)} ms  relay p50/p95/p99 ${pct(win.relay, 0.5)}/${pct(win.relay, 0.95)}/${pct(win.relay, 0.99)} ms  lost ${all.lost}/${all.got}  fail ${all.connFail} drop ${all.dropped} busy ${all.busy}  |  server ${st.err ? st.err : `online ${st.online} playing ${st.playing} rooms ${st.rooms} in ${st.inPerSec}/s out ${st.outPerSec}/s ${st.outKBs} KB/s skipped ${st.dropped} rss ${st.rss} MB`}`);
    win.rtt = []; win.relay = [];
  }, 10000);
  function end() {
    clearInterval(show);
    const out = summary(all); out.players = PLAYERS; out.secs = SECS; out.url = URL_; out.server = stats;
    out.serverPeak = stats.reduce((a, s) => ({ online: Math.max(a.online, s.online || 0), playing: Math.max(a.playing, s.playing || 0), rss: Math.max(a.rss, s.rss || 0), outPerSec: Math.max(a.outPerSec, s.outPerSec || 0), outKBs: Math.max(a.outKBs, s.outKBs || 0), skipped: a.skipped + (s.dropped || 0) }), { online: 0, playing: 0, rss: 0, outPerSec: 0, outKBs: 0, skipped: 0 });
    console.log('\nSummary\n' + JSON.stringify({ ...out, server: undefined }, null, 1));
    if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(out, null, 1));
    process.exit(0);
  }
}
