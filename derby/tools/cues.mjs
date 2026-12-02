// Which of the mixer's cues (src/sfx.js) the game asks for, map by map: a bot round played by hand, with the mixer's
// counting on (window.__sfxCount). The answer decides which clip sets src/sfx-bank.js the page needs (derby/src/sfxuse.js).
//   npm start   then   node derby/tools/cues.mjs [map ...] [--secs 60]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const args = process.argv.slice(2);
const si = args.indexOf('--secs'), SECS = si >= 0 ? +args.splice(si, 2)[1] : 60;
const MAPS = args.length ? args : ['arena', 'steel', 'base', 'fair', 'empire', 'capital', 'tokyo'];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
const all = {};
for (const id of MAPS) {
  const page = await browser.newPage({ viewport: { width: 844, height: 390 } });
  await page.addInitScript(() => { window.__sfxCount = true; });
  await page.goto('http://localhost:8080/?map=' + id + '&q=6&report=0');
  await page.waitForFunction(() => window.__derby && document.getElementById('go'), null, { timeout: 300000 });
  await page.evaluate(() => { window.__hold = true; document.getElementById('go').click(); });
  for (let s = 0; s < SECS * 30; s += 30) {
    await page.evaluate(() => {
      const d = window.__derby;
      for (let i = 0; i < 30; i++) {
        const p = d.player(); if (p) { p.throttle = 1; p.steer = Math.sin(d.game.time * 0.7) * 0.6; p.firing = true; p.fire = true; }
        d.step(1 / 30);
        if (p && p.dead && d.mode.resetPlayer) d.mode.resetPlayer();
      }
    });
  }
  const req = await page.evaluate(() => { const r = window.__derby.audioMix.stats().req; const o = {}; for (const [k, v] of Object.entries(r)) o[k] = Object.values(v).reduce((a, b) => a + b, 0); return o; });
  console.log(id, JSON.stringify(req));
  for (const [k, v] of Object.entries(req)) all[k] = (all[k] || 0) + v;
  await page.close();
}
console.log('ALL', JSON.stringify(all));
await browser.close();
