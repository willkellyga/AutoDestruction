#!/usr/bin/env node
// Regression sweep before a release: every map on the start card, on a desktop and on a phone, played through the real
// buttons from the mode's card to the results and back to the home screen, with the garage opened at the end. The
// player's car is driven by the game's own AI (as in playtest.cjs). It reports anything that looks broken: a page error,
// a console error, a failed request, a car off the map or with a position or health that is not a number, "NaN" or
// "undefined" on screen, a pause that does not pause, a wreck screen that never clears, a round that never ends, and
// buttons that are missing or do nothing.
//   node derby/build.mjs && node derby/tools/regress.cjs
//   node derby/tools/regress.cjs --maps arena,tokyo --profiles phone [--max 480] [--first] [--garage | --garage-only]
//   node derby/tools/regress.cjs --edge [--only keepGoing,again]   (idle players, hard and easy, Keep going, Main menu
//   mid-round, Play again)
//   (--first: a first visit too; --garage: every tab and card in the garage pressed, bought or fitted, and the test drive)
// Needs Playwright (preinstalled in Claude's cloud machines). About 1-3 real minutes a round; run at most 2 at once.
const { chromium, devices } = require('playwright');
const path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const MAPS = arg('maps', 'empire,capital,tokyo,base,fair,arena,steel').split(',');
const PROFILES = arg('profiles', 'desktop,phone').split(',');
const MAX = +arg('max', 480);   // game seconds before a round is called stuck
const FILE = 'file://' + path.resolve(arg('dist', path.resolve(__dirname, '../dist')), 'auto-destruction.html');
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];
const PROFILE = {
  desktop: { viewport: { width: 1280, height: 720 } },
  phone: { ...devices['iPhone 13'], deviceScaleFactor: 1 },   // (1x: the software renderer is slow enough as it is)
};
const SAVE = { scrap: 6000, played: true, owned: {}, load: null, taught: { drive: 1, fire: 1, heavy: 1, drift: 1, glow: 1 } };

// what is on screen: the visible elements among the game's panels, and any NaN or undefined in their text
const LOOK = () => {
  const shown = (id) => { const e = document.getElementById(id); return !!(e && !e.hidden && e.getBoundingClientRect().width > 0); };
  const panels = ['home', 'menu', 'stages', 'garage', 'over', 'pause', 'dead', 'first', 'loading', 'learn', 'touch', 'racehud'].filter(shown);
  const text = document.body.innerText || '';
  const bad = (text.match(/[^\n]{0,30}\b(NaN|undefined|null|Infinity|\[object Object\])\b[^\n]{0,30}/g) || []).slice(0, 4);
  return { panels, bad };
};

async function round(browser, map, prof, first, o = {}) {
  const ctx = await browser.newContext(PROFILE[prof]);
  const probs = [], note = (k, m) => { if (probs.length < 40) probs.push(`${k}: ${String(m).slice(0, 220)}`); };
  if (!first) await ctx.addInitScript((s) => { try { if (!localStorage.getItem('auto-destruction-save-1')) localStorage.setItem('auto-destruction-save-1', JSON.stringify(s)); } catch (e) { /* none */ } }, { ...SAVE, load: { ...SAVE.load, ...(o.load || {}) } });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => note('page error', e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '').trim()));
  pg.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU stall|swiftshader|favicon|ERR_FILE_NOT_FOUND.*(report|crumb)/i.test(m.text())) note('console', m.text()); });
  pg.on('requestfailed', (r) => { if (!/\/(report|crumb|ws)\b|favicon/.test(r.url())) note('request failed', r.url().slice(-80) + ' ' + (r.failure() || {}).errorText); });
  const t0 = Date.now(), url = first ? `${FILE}?report=0` : `${FILE}?map=${map}&report=0${prof === 'phone' ? '&touch=1' : ''}`;
  await pg.goto(url);
  await pg.waitForFunction(() => window.__derby && window.__derby.game && window.__derby.player, null, { timeout: 300000 });
  const loadS = (Date.now() - t0) / 1000;
  const out = { map, prof, first, loadS, steps: [], o };
  const step = (s) => out.steps.push(s);
  let look = await pg.evaluate(LOOK);
  if (look.bad.length) note('on screen at load', look.bad.join(' | '));
  // start the round the way a player does: the card's Start (or, on a first visit, a click anywhere)
  const start = await pg.evaluate(({ first, level }) => {
    window.__hold = true;
    const D = window.__derby, el = document.getElementById(first ? 'first' : 'go');
    if (level && D.mode.levels) D.mode.levels.set(level);
    if (!el || el.hidden) return 'no ' + (first ? 'first-visit card' : 'Start button') + ' (showing: ' + ['home', 'menu', 'first'].filter((i) => !document.getElementById(i).hidden).join(',') + ')';
    el.click();
    return D.game.state;
  }, { first, level: o.level });
  if (start !== 'play') note('start', `after Start the game is "${start}", not playing`);
  step('started');
  // the round: driven by the game's AI; checked once a second
  let paused = false, deadSeen = 0, deadLong = 0, endT = null, lastT = 0;
  for (;;) {
    const r = await pg.evaluate(({ prof, MAX, doPause, o }) => {
      const D = window.__derby, G = D.game, out = { issues: [] };
      for (let i = 0; i < 300 && G.state !== 'over' && G.time < MAX; i++) {
        const p = D.player();
        if (p && !p.dead && !p.driver && G.state === 'play' && !o.idle) { if (D.mode.pilot) D.mode.pilot(true); else if (D.mode.adopt) D.mode.adopt(p); }
        // quit mid-round: the round's menu, then Main menu
        if (o.quit && G.time > 30 && G.state === 'play') {
          D.pauseOn(); document.getElementById('pause-home').click(); for (let k = 0; k < 10; k++) D.step(1 / 30);
          out.quit = { home: !document.getElementById('home').hidden, state: G.state, paused: G.paused, cards: document.querySelectorAll('#home-cards button').length };
          return out;
        }
        if (G.paused && !out.pausedNow) D.pauseOff();
        D.step(1 / 30);
        if (i % 30 === 29) {
          for (const c of D.cars) {
            if (c.gone) continue;
            if (![c.x, c.z, c.y || 0, c.hp].every(Number.isFinite)) out.issues.push(`${c.name || 'a car'} has x ${c.x} z ${c.z} y ${c.y} hp ${c.hp}`);
            const M = D.MAP; if (M.WX && (c.x < -60 || c.z < -60 || c.x > M.WX + 60 || c.z > M.WZ + 60) && !c.dead && G.state !== 'garage') out.issues.push(`${c.name || 'a car'} off the map at ${c.x | 0},${c.z | 0}`);
          }
          if (p && !p.dead && (p.fy || 0) + (p.y || 0) < -30) out.issues.push(`the player fell to y ${((p.fy || 0) + (p.y || 0)).toFixed(0)}`);
        }
        if (doPause && G.time > 20 && G.state === 'play' && !out.pauseDone) {
          D.pauseOn();
          const t = G.time; for (let k = 0; k < 10; k++) D.step(1 / 30);
          const box = document.getElementById('pause');
          out.pause = { shown: !box.hidden, froze: G.time === t, paused: G.paused };
          document.getElementById('pause-go').click();
          out.pause.resumed = !G.paused && box.hidden;
          out.pauseDone = true;
        }
      }
      const p = D.player();
      out.state = G.state; out.time = G.time; out.dead = !!(p && p.dead) || G.state === 'dead';
      out.deadShown = !document.getElementById('dead').hidden;
      out.touch = !document.getElementById('touch').hidden && document.getElementById('t-fire').getBoundingClientRect().width > 0;
      return out;
    }, { prof, MAX, doPause: !paused && !o.quit, o });
    if (o.quit && r.quit) {
      step('quit to the menu');
      if (!r.quit.home || r.quit.paused || !r.quit.cards) note('quit', 'Main menu from the round menu: ' + JSON.stringify(r.quit));
      out.quitDone = true; break;
    }
    for (const i of new Set(r.issues)) note('during the round', i);
    if (r.pause) {
      paused = true; step('paused and resumed');
      if (!r.pause.shown || !r.pause.froze || !r.pause.resumed) note('pause', JSON.stringify(r.pause));
    }
    if (r.dead) { deadSeen++; deadLong++; if (deadLong > 3) note('wreck screen', `still wrecked after ${deadLong * 10} s`); } else deadLong = 0;
    if (prof === 'phone' && r.state === 'play' && !r.dead && !r.touch && !out.touchNoted) { out.touchNoted = true; note('touch', 'the touch controls are not showing on the phone'); }
    if (r.state === 'over' && o.keepGoing && !out.kept) {
      // the win card's Keep going (survival): the round goes on, and ends again later with its own card
      await pg.waitForTimeout(2500);
      const k = await pg.evaluate(() => { const b = document.getElementById('over-more'), D = window.__derby; const vis = !!(b && !document.getElementById('over').hidden && b.getBoundingClientRect().width > 0); if (vis) b.click(); for (let i = 0; i < 10; i++) D.step(1 / 30); return { vis, state: D.game.state, label: b && b.innerText }; });
      out.kept = k; step('keep going: ' + JSON.stringify(k));
      if (!k.vis) { note('keep going', 'no Keep going button on the card'); endT = r.time; break; }
      if (k.state !== 'play') note('keep going', 'Keep going did not go back to the round (state ' + k.state + ')');
      lastT = r.time; continue;
    }
    if (r.state === 'over') { endT = r.time; break; }
    if (r.time >= MAX || r.time === lastT) { note('round', `not over after ${r.time.toFixed(0)} s of play (state ${r.state})`); break; }
    lastT = r.time;
  }
  out.gameS = endT;
  // the results card: its text, and the buttons on it
  if (endT !== null) {
    await pg.evaluate(() => { for (let i = 0; i < 60; i++) window.__derby.step(1 / 30); });
    // (the card comes up 1.6 real seconds after the round ends: main.js over; with two software-rendered browsers busy
    // on Empire a frame can run long enough to push that past a fixed 2.5 s wait, so wait for the card itself, up to 15 s)
    await pg.waitForFunction(() => !document.getElementById('over').hidden, null, { timeout: 15000 }).catch(() => {});
    await pg.waitForTimeout(600);
    const card = await pg.evaluate(() => {
      const t = (id) => (document.getElementById(id) || {}).innerText || '';
      const btn = (id) => { const e = document.getElementById(id); return !!(e && !e.hidden && e.getBoundingClientRect().width > 0); };
      return { shown: !document.getElementById('over').hidden, title: t('over-t'), kicker: t('over-k'), sub: t('over-sub'), rows: t('over-rows').split('\n').length, stats: t('over-stats').replace(/\n/g, ' '), pay: t('over-pay').replace(/\n/g, ' '), go: btn('over-go'), maps: btn('over-maps'), garage: btn('over-garage') || btn('over-buy') };
    });
    out.card = card;
    if (!card.shown) note('results', 'the results card is not showing');
    if (!card.go || !card.maps) note('results', `missing buttons: play again ${card.go}, menu ${card.maps}`);
    if (/NaN|undefined/.test(JSON.stringify(card))) note('results', 'NaN or undefined on the card: ' + JSON.stringify(card).slice(0, 300));
    step('results: ' + card.title);
    // Play again: the page loads again on the same map, straight to the mode's card
    if (o.again) {
      await Promise.all([pg.waitForNavigation({ timeout: 60000 }).catch(() => null), pg.evaluate(() => document.getElementById('over-go').click())]);
      await pg.waitForFunction(() => window.__derby && window.__derby.game, null, { timeout: 300000 }).catch(() => {});
      const a = await pg.evaluate(() => ({ map: window.__derby && window.__derby.MAP.id, menu: !document.getElementById('menu').hidden, go: document.getElementById('go').innerText }));
      step('play again: ' + JSON.stringify(a));
      if (a.map !== map || !a.menu) note('play again', 'Play again did not land on the same map\'s card: ' + JSON.stringify(a));
      out.probs = probs; out.realS = (Date.now() - t0) / 1000; out.gameS = endT;
      await ctx.close();
      return out;
    }
    // back to the home screen, then the garage and out again
    const home = await pg.evaluate((PARTS) => {
      document.getElementById('over-maps').click();
      const D = window.__derby; for (let i = 0; i < 20; i++) D.step(1 / 30);
      const res = { home: !document.getElementById('home').hidden, homeFlag: D.game.home };
      const card = document.querySelector('#home-cards button, #home-cards .card, #home-cards [data-id]');
      res.cards = document.querySelectorAll('#home-cards button').length;
      D.openGarage('home'); for (let i = 0; i < 20; i++) D.step(1 / 30);
      res.garage = !document.getElementById('garage').hidden && D.game.state === 'garage';
      // every part's try-out in the garage (fires the gun at the target, runs the gadget), then leave by its Done button
      res.tried = 0;
      for (const [slot, keys] of Object.entries(PARTS)) for (const key of keys) {
        try { D.tryPart(slot, key); for (let i = 0; i < 25; i++) D.step(1 / 30); res.tried++; } catch (e) { res.tryErr = (res.tryErr || '') + slot + ' ' + key + ': ' + e.message + ' '; }
      }
      const done = document.querySelector('#garage .g-drive'); res.doneBtn = !!done; if (done) done.click();
      for (let i = 0; i < 20; i++) D.step(1 / 30);
      res.backHome = !document.getElementById('home').hidden;
      return res;
    }, PARTS);
    out.home = home;
    if (!home.home) note('menu', 'the Menu button on the results card did not show the home screen');
    if (!home.cards) note('menu', 'no mode cards on the home screen');
    if (!home.garage) note('garage', 'the garage did not open from the home screen');
    if (home.tryErr) note('garage', home.tryErr);
    if (!home.backHome) note('garage', 'Done in the garage did not go back to the home screen');
    step('home and garage');
  }
  look = await pg.evaluate(LOOK);
  if (look.bad.length) note('on screen at the end', look.bad.join(' | '));
  out.probs = probs; out.realS = (Date.now() - t0) / 1000;
  await ctx.close();
  return out;
}

// The garage, through its own buttons: every tab, every card pressed twice (on the car to look at, then bought or
// fitted), a paint, the test drive, and Done. Checks each press did what the card said: a part bought costs its price
// and is fitted, one that needs more Power than the body has is refused, and the car on the turntable is the build.
async function garagePass(browser, prof) {
  const ctx = await browser.newContext(PROFILE[prof]);
  const probs = [], note = (k, m) => { if (probs.length < 40) probs.push(`${k}: ${String(m).slice(0, 220)}`); };
  await ctx.addInitScript((s) => { try { if (!localStorage.getItem('auto-destruction-save-1')) localStorage.setItem('auto-destruction-save-1', JSON.stringify(s)); } catch (e) { /* none */ } }, { ...SAVE, scrap: 20000 });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => note('page error', e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '').trim()));
  pg.on('console', (m) => { if (m.type() === 'error' && !/WebGL|GPU stall|swiftshader|favicon/i.test(m.text())) note('console', m.text()); });
  const t0 = Date.now();
  await pg.goto(`${FILE}?report=0${prof === 'phone' ? '&touch=1' : ''}`);
  await pg.waitForFunction(() => window.__derby && window.__derby.game && window.__derby.game.home, null, { timeout: 300000 });
  const r = await pg.evaluate(async () => {
    window.__hold = true;
    const D = window.__derby, S = D.save, out = { bought: 0, fitted: 0, refused: 0, issues: [], tabs: 0 };
    const tick = (n = 6) => { for (let i = 0; i < n; i++) D.step(1 / 30); };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    document.querySelector('.h-card.garage').click(); tick();
    if (document.getElementById('garage').hidden) { out.issues.push('the garage card on the home screen did not open the garage'); return out; }
    const tabs = [...document.querySelectorAll('#garage [data-tab]')].map((b) => b.dataset.tab).filter((v, i, a) => a.indexOf(v) === i);
    for (const tab of tabs) {
      const tb = document.querySelector(`#garage .g-tabs [data-tab="${tab}"], #garage button[data-tab="${tab}"]`); if (!tb) continue;
      tb.click(); tick(); out.tabs++;
      const keys = [...document.querySelectorAll(`#garage .g-card[data-slot="${tab}"]`)].map((c) => c.dataset.key);
      for (const key of keys) {
        const card = () => document.querySelector(`#garage .g-card[data-slot="${tab}"][data-key="${key}"]`);
        if (!card()) { out.issues.push(`${tab} ${key}: card gone after a render`); continue; }
        const scrap = S.scrap, had = (S.owned[tab] || []).includes(key);
        card().click(); tick(10);
        if (card() && !(S.load[tab] === key) && !had) card().click();   // the second press buys it
        tick(10);
        const own = (S.owned[tab] || []).includes(key), on = S.load[tab] === key;
        if (!had && own) { out.bought++; if (S.scrap > scrap - 1) out.issues.push(`${tab} ${key}: bought for nothing`); }
        if (on) out.fitted++;
        else if (own && tab !== 'paint') { out.refused++; }
        // the car on the turntable is the build that is fitted (or the one being looked at)
        const p = D.player();
        if (!p) out.issues.push(`${tab} ${key}: no car on the turntable`);
        else if (on && tab in p.load && p.load[tab] !== key && tab !== 'paint') out.issues.push(`${tab} ${key}: fitted but the car shows ${p.load[tab]}`);
        if (!Number.isFinite(S.scrap) || S.scrap < 0) out.issues.push(`${tab} ${key}: scrap is ${S.scrap}`);
        const txt = document.getElementById('garage').innerText;
        if (/NaN|undefined|Infinity/.test(txt)) out.issues.push(`${tab} ${key}: "${(txt.match(/.{0,30}(NaN|undefined|Infinity).{0,30}/) || [''])[0]}"`);
      }
    }
    // the test drive and back
    const test = document.querySelector('#garage .g-test');
    if (test && !test.hidden) {
      test.click(); tick(60);
      out.test = D.game.state;
      if (D.game.state !== 'test') out.issues.push('Test drive did not start a test drive (state ' + D.game.state + ')');
      document.getElementById('test-back').click(); tick(20);
      if (D.game.state !== 'garage') out.issues.push('Back from the test drive did not come back to the garage (state ' + D.game.state + ')');
    } else out.issues.push('no Test drive button');
    document.querySelector('#garage .g-drive').click(); tick(20);
    await sleep(50);
    if (document.getElementById('home').hidden) out.issues.push('Done did not go back to the home screen');
    out.load = S.load; out.scrap = S.scrap;
    return out;
  });
  for (const i of r.issues || []) note('garage', i);
  console.log(`garage      ${prof.padEnd(8)} ${r.tabs} tabs, ${r.bought} bought, ${r.fitted} fitted, ${r.refused} owned but not fitted (Power)  scrap left ${Math.round(r.scrap)}  (${((Date.now() - t0) / 1000).toFixed(0)}s real)  ${probs.length ? probs.length + ' PROBLEMS' : 'ok'}`);
  for (const p of probs) console.log('    ' + p);
  await ctx.close();
  return probs.length;
}

let PARTS;
(async () => {
  const PM = await import(path.resolve(__dirname, '../src/parts.js')), P = PM.PARTS;
  SAVE.load = { ...PM.STARTER };   // (a save with no build is no save: the game would start over as a first visit)
  PARTS = Object.fromEntries(Object.entries(P).filter(([s]) => s !== 'body' && s !== 'armour' && s !== 'wheels').map(([s, o]) => [s, Object.keys(o)]));
  const jobs = [];
  if (process.argv.includes('--first')) for (const prof of PROFILES) jobs.push(['arena', prof, true]);
  for (const map of MAPS) for (const prof of PROFILES) jobs.push([map, prof, false]);
  let fails = 0;
  if (process.argv.includes('--garage') || process.argv.includes('--garage-only')) for (const prof of PROFILES) {
    const browser = await chromium.launch({ args: ARGS });
    try { if (await garagePass(browser, prof)) fails++; } catch (e) { console.log(`garage ${prof}: the test itself failed: ${e.message.split('\n')[0]}`); fails++; }
    await browser.close();
  }
  if (process.argv.includes('--garage-only')) jobs.length = 0;
  // the edges: a player who never drives (the race closes, the arena and the horde wreck them), the hard and easy levels,
  // Keep going after a survival win, and Main menu from the round's menu
  if (process.argv.includes('--edge')) {
    jobs.length = 0;
    for (const map of ['empire', 'arena', 'base']) jobs.push([map, 'desktop', false, { idle: true }]);
    for (const map of ['tokyo', 'steel', 'fair']) jobs.push([map, 'desktop', false, { level: 'hard' }]);
    for (const map of ['capital', 'arena']) jobs.push([map, 'phone', false, { level: 'easy' }]);
    // (Keep going needs a win: the big truck lasts)
    jobs.push(['base', 'desktop', false, { keepGoing: true, load: { body: 'kingpin', primary: 'minigun', roof: 'mortar', door: 'rockets', secondary: 'seekers', front: 'saws', armour: 'heavy', engine: 'blower', gadget: 'shield' } }]);
    for (const map of ['empire', 'fair', 'steel']) jobs.push([map, 'phone', false, { quit: true }]);
    for (const map of ['arena', 'tokyo']) jobs.push([map, 'desktop', false, { again: true }]);
    const only = arg('only', '');   // --only keepGoing,again: just those edges
    if (only) { const keep = only.split(','); for (let i = jobs.length - 1; i >= 0; i--) if (!keep.some((k) => k in jobs[i][3])) jobs.splice(i, 1); }
  }
  for (const [map, prof, first, o] of jobs) {
    const browser = await chromium.launch({ args: ARGS });
    let r;
    try { r = await round(browser, map, prof, first, o); } catch (e) { r = { map, prof, first, probs: ['the test itself failed: ' + e.message.split('\n')[0]], steps: [] }; }
    await browser.close();
    const c = r.card || {};
    console.log(`${(first ? 'first visit' : map).padEnd(11)} ${prof.padEnd(8)}${o ? ' ' + JSON.stringify(o) : ''} load ${r.loadS ? r.loadS.toFixed(0) + 's' : '-'}  play ${r.gameS != null ? r.gameS.toFixed(0) + 's' : '-'}  ${c.title ? '"' + c.title + '" ' + (c.sub || '') : ''}  (${r.realS ? r.realS.toFixed(0) : '?'}s real)  ${r.probs.length ? r.probs.length + ' PROBLEMS' : 'ok'}`);
    for (const p of r.probs) console.log('    ' + p);
    if (r.probs.length) fails++;
  }
  console.log(fails ? `${fails} runs had problems` : 'all ok');
  process.exit(fails ? 1 : 0);
})();
