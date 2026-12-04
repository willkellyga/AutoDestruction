#!/usr/bin/env node
// Balance test drives: whole rounds played headless with the player's car driven by the game's own AI (the same driver
// the rivals use, so it aims about as well as a Normal rival, but its guns do the player's full damage). For each map
// and build it reports how the round went: the result card, wrecks, deaths, damage dealt and taken, scrap.
//   node derby/build.mjs && node derby/tools/playtest.cjs                       every mode, every build below
//   node derby/tools/playtest.cjs --maps arena,base --builds starter,top --runs 2 [--max 600] [--dist other/derby/dist]
// Needs Playwright (preinstalled in Claude's cloud machines). About 2-6 real minutes a round.
const { chromium } = require('playwright');
const path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BUILDS = {
  starter: { body: 'scrapper', primary: 'mg', roof: 'none', door: 'none', secondary: 'rockets', front: 'plow', armour: 'none', wheels: 'street', engine: 'stock', gadget: 'none' },
  mid: { body: 'viper', primary: 'minigun', roof: 'twin', door: 'none', secondary: 'cannon', front: 'spikes', armour: 'medium', wheels: 'offroad', engine: 'v8', gadget: 'nitro' },
  top: { body: 'kingpin', primary: 'minigun', roof: 'mortar', door: 'rockets', secondary: 'seekers', front: 'saws', armour: 'heavy', wheels: 'street', engine: 'blower', gadget: 'shield' },
  rammer: { body: 'kingpin', primary: 'mg', roof: 'none', door: 'blades', secondary: 'none', front: 'spikes', armour: 'heavy', wheels: 'monster', engine: 'diesel', gadget: 'nitro' },
  speed: { body: 'stiletto', primary: 'mg', roof: 'none', door: 'guns', secondary: 'rockets', front: 'bumper', armour: 'light', wheels: 'slicks', engine: 'jet', gadget: 'nitro' },
};
const MAPS = (arg('maps', 'empire,base,arena')).split(',');
const NAMES = (arg('builds', 'starter,mid,top,rammer')).split(',');
const RUNS = +arg('runs', 1), MAX = +arg('max', 600);   // game seconds before a round is called
const FILE = 'file://' + path.resolve(arg('dist', path.resolve(__dirname, '../dist')), 'auto-destruction.html');   // (--dist: another build's dist folder, to compare)

async function round(browser, map, name) {
  const pg = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
  const t0 = Date.now();
  await pg.goto(`${FILE}?map=${map}&report=0&q=0`);
  await pg.waitForFunction(() => window.__derby && window.__derby.startGame && window.__derby.player, null, { timeout: 240000 });
  await pg.evaluate((L) => {
    window.__hold = true; const D = window.__derby;
    D.save.played = true; Object.assign(D.save.load, L); D.spawnPlayer({ ...D.MAP.spawn });   // (the car on the page was built from the old load: build the chosen one, as leaving the garage does)
    D.startGame(); window.__dlog = []; window.__big = [];
    // a hit over 65 (balance rule 3): keep where it came from
    const push = window.__dlog.push.bind(window.__dlog);
    window.__dlog.push = (e) => { if (e[2] > 65 && window.__big.length < 6) window.__big.push(e.join(' ') + ' @ ' + new Error().stack.split('\n').slice(2, 5).map((l) => l.trim().replace(/^at /, '').replace(/\(.*\//, '(')).join(' < ')); return push(e); };
  }, BUILDS[name]);
  let res;
  for (;;) {
    res = await pg.evaluate((MAX) => {
      const D = window.__derby, G = D.game;
      for (let i = 0; i < 300 && G.state !== 'over'; i++) {
        const p = D.player();
        if (p && !p.dead && !p.driver && (G.state === 'play')) { if (D.mode.pilot) D.mode.pilot(true); else if (D.mode.adopt) D.mode.adopt(p); }
        if (G.paused) { D.pauseOff(); window.__unpaused = (window.__unpaused || 0) + 1; }   // (headless, the page can lose focus and pause the round)
        D.step(1 / 30);
        if (G.time > MAX) break;
      }
      return { state: G.state, time: G.time, unpaused: window.__unpaused || 0 };
    }, MAX);
    if (process.env.V) console.error(`  ${map} ${name} t=${Math.round(res.time)} ${res.state} unpaused ${res.unpaused} (${Math.round((Date.now() - t0) / 1000)}s real)`);
    if (res.state === 'over' || res.time > MAX) break;
  }
  const out = await pg.evaluate(() => {
    const D = window.__derby, G = D.game, log = window.__dlog || [];
    let dealt = 0, taken = 0, big = 0, bigTaken = 0, bigBy = '';
    for (const [who, by, d] of log) { if (by === 'You' && who !== 'You') { dealt += d; big = Math.max(big, d); } if (who === 'You') { taken += d; if (d > bigTaken) { bigTaken = d; bigBy = by; } } }
    const t = (id) => (document.getElementById(id) || {}).textContent || '';
    const txt = G.state === 'over' ? [t('over-k'), t('over-t'), t('over-sub'), t('over-stats'), t('over-l')].filter(Boolean).join(' · ').replace(/\s+/g, ' ').slice(0, 170) : '(called at the time limit)';
    return { time: G.time, kills: G.kills, deaths: G.deaths, scrap: Math.round(G.scrap - (G.scrap0 || 0)), dealt: Math.round(dealt), taken: Math.round(taken), big: Math.round(big), bigTaken: Math.round(bigTaken), bigBy, over65: window.__big, card: txt };
  });
  await pg.close();
  return { ...out, secs: Math.round((Date.now() - t0) / 1000), errs: errs.slice(0, 3) };
}

(async () => {
  for (const map of MAPS) for (const name of NAMES) for (let r = 0; r < RUNS; r++) {
    const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });   // (a fresh one each round: one crashed tab took the rest down)
    try {
      const o = await round(browser, map, name);
      console.log(`${map.padEnd(8)} ${name.padEnd(8)} ${String(Math.round(o.time)).padStart(4)}s  wrecks ${o.kills}  deaths ${o.deaths}  dealt ${o.dealt}  taken ${o.taken}  biggest hit ${o.big}/${o.bigTaken} taken (${o.bigBy})  scrap ${o.scrap}  | ${o.card}${o.errs.length ? '  ERR ' + o.errs.join(' / ') : ''}  (${o.secs}s real)`);
      for (const b of o.over65 || []) console.log(`    over 65: ${b}`);
    } catch (e) { console.log(`${map} ${name} FAILED ${e.message.split('\n')[0]}`); }
    await browser.close().catch(() => {});
  }
})();
