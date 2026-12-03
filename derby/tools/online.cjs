#!/usr/bin/env node
// Online regression test: the game server on this machine and two players on it, each in their own browser window,
// going in the way a player does (Online on the home screen, one tap on a mode's card) and playing the round through,
// driven by the game's own AI. Reports each player's results card and anything broken (page errors, a round that never
// starts or never ends). By default a race with one player in a Kingpin truck and the other in a fast Stiletto, the case
// where the slower car used to run out of time (the race closed 40 s after the first car home).
//   node derby/build.mjs && node derby/tools/online.cjs [--mode race|base|arena] [--map empire] [--max 600]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const MODE = arg('mode', 'race'), MAP = arg('map', MODE === 'race' ? 'empire' : ''), MAX = +arg('max', 600);
const PORT = 19000 + Math.floor(Math.random() * 1000);
const PLAYERS = {
  truck: { body: 'kingpin', primary: 'mg', roof: 'none', door: 'none', secondary: 'rockets', front: 'plow', armour: 'heavy', wheels: 'street', engine: 'stock', gadget: 'none' },
  fast: { body: 'stiletto', primary: 'mg', roof: 'none', door: 'none', secondary: 'rockets', front: 'bumper', armour: 'none', wheels: 'slicks', engine: 'jet', gadget: 'nitro' },
};
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-online-'));
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: DATA, AD_WAIT: '6000', AD_LOAD: '120000', ...(MAP ? { AD_MAP: MAP } : {}) };
  const srv = spawn(process.execPath, [path.resolve(__dirname, '../server/server.mjs')], { env });
  let srvLog = ''; srv.stdout.on('data', (d) => { srvLog += d; }); srv.stderr.on('data', (d) => { srvLog += d; });
  await wait(1500);
  const browser = await chromium.launch({ args: ARGS });
  const probs = [], note = (who, m) => probs.push(`${who}: ${String(m).slice(0, 240)}`);
  const pages = {};
  for (const [who, load] of Object.entries(PLAYERS)) {
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(([load]) => {
      try {
        if (!localStorage.getItem('auto-destruction-save-1')) localStorage.setItem('auto-destruction-save-1', JSON.stringify({ scrap: 0, played: true, owned: {}, load, taught: { drive: 1, fire: 1, heavy: 1, drift: 1, glow: 1 } }));
        localStorage.setItem('ad-play', 'online');
      } catch (e) { /* none */ }
    }, [load]);
    const pg = await ctx.newPage();
    pg.on('pageerror', (e) => note(who, 'page error ' + e.message));
    pg.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU stall|favicon/i.test(m.text())) note(who, 'console ' + m.text()); });
    await pg.goto(`http://localhost:${PORT}/?as=${who}&report=0`);
    await pg.waitForFunction(() => window.__derby && window.__derby.game && window.__derby.game.home, null, { timeout: 300000 });
    pages[who] = pg;
  }
  // one tap on the mode's card, both players
  for (const [who, pg] of Object.entries(pages)) {
    const ok = await pg.evaluate((mode) => { const b = document.querySelector(`.h-card.${mode}`); if (!b) return false; b.click(); return true; }, MODE);
    if (!ok) note(who, `no .h-card.${MODE} on the home screen`);
  }
  // each page loads the round's map; then the round starts by itself
  for (const [who, pg] of Object.entries(pages)) {
    try {
      await pg.waitForURL(/[?&]mp=/, { timeout: 30000 }).catch(() => {});
      await pg.waitForFunction(() => window.__derby && window.__derby.net, null, { timeout: 300000 });
    } catch (e) { note(who, 'never got into a round: ' + e.message.split('\n')[0]); }
  }
  const started = await Promise.all(Object.values(pages).map((pg) => pg.waitForFunction(() => window.__derby.game.state === 'play', null, { timeout: 240000 }).then(() => true, () => false)));
  Object.keys(pages).forEach((who, k) => { if (!started[k]) note(who, 'the round never started'); });
  // play: each page steps a few seconds at a time, in turn, so they keep close in time
  for (const pg of Object.values(pages)) await pg.evaluate(() => { window.__hold = true; });
  const done = {};
  const t0 = Date.now();
  while (Object.keys(done).length < 2 && Date.now() - t0 < 40 * 60000) {
    for (const [who, pg] of Object.entries(pages)) {
      if (done[who]) continue;
      const r = await pg.evaluate((MAX) => {
        const D = window.__derby, G = D.game;
        for (let i = 0; i < 60 && G.state !== 'over'; i++) {
          const p = D.player();
          if (p && !p.dead && !p.driver && G.state === 'play') { if (D.mode.pilot) D.mode.pilot(true); else if (D.mode.adopt) D.mode.adopt(p); }
          D.step(1 / 30);
        }
        const h = D.mode.raceHud && D.mode.raceHud();
        return { state: G.state, time: G.time, closing: h && h.closing, lap: h && h.lap, place: h && h.place };
      }, MAX);
      if (r.state === 'over' || r.time > MAX) done[who] = r;
      else if (r.closing && !pages[who].closingSeen) { pages[who].closingSeen = r.closing; console.log(`  ${who}: the race closes in ${r.closing} s (lap ${r.lap}, game time ${r.time.toFixed(0)} s)`); }
    }
  }
  await wait(2500);
  for (const [who, pg] of Object.entries(pages)) {
    const card = await pg.evaluate(() => ({ shown: !document.getElementById('over').hidden, title: document.getElementById('over-t').innerText, sub: document.getElementById('over-sub').innerText, rows: document.getElementById('over-rows').innerText.replace(/\n/g, ' ') }));
    const r = done[who] || {};
    console.log(`${who.padEnd(6)} ${PLAYERS[who].body.padEnd(9)} ${r.state === 'over' ? 'round over' : 'NOT over'} at ${r.time ? r.time.toFixed(0) : '?'} s  "${card.title}" ${card.sub}`);
    console.log(`         ${card.rows.slice(0, 300)}`);
    if (!card.shown) note(who, 'no results card');
    if (MODE === 'race' && /Out of time/i.test(card.title)) note(who, 'ran out of time');
  }
  for (const p of probs.slice(0, 30)) console.log('  PROBLEM ' + p);
  if (process.env.V) console.log(srvLog);
  await browser.close(); srv.kill();
  console.log(probs.length ? `${probs.length} problems` : 'ok');
  process.exit(probs.length ? 1 : 0);
})();
