// How long each map takes to load, and how much memory it holds once the round is up, on a phone-like page.
//   npm run build && npm start   (another terminal)   then   node derby/tools/loadprobe.mjs [map ...] [--url http://localhost:8080/] [--cpu 4] [--json] [--gpu] [--headed]
// For each map it opens a fresh page (nothing cached) as a touch phone (844 by 390), with the CPU slowed --cpu times
// (default 4, a fair stand-in for a mid phone), and reports:
//   page    ms from the address to the game's code starting (download and parse)
//   build   ms from there to the map built (page.html's loading bar, the same two numbers it keeps in ad-load-ms)
//   heap    the JS heap after a garbage collection, 5 s after the map is up
//   arrays  typed arrays' memory then (outside the JS heap: the world's grids, mesh lists not yet let go)
//   audio   decoded sound in memory (every AudioBuffer made: decodeAudioData and createBuffer, at the context's rate)
//   gpu     what was handed to WebGL and not deleted: buffers and textures (an estimate: 4 bytes a texel, mips left out)
//   bytes   what came over the network (sum of response bodies, as sent)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const URL0 = opt('--url', 'http://localhost:8080/'), CPU = +opt('--cpu', '4'), JSON_OUT = args.includes('--json'), GPU = args.includes('--gpu'), HEADED = args.includes('--headed');
const maps = args.filter((a) => !a.startsWith('--'));
const MAPS = maps.length ? maps : ['arena', 'steel', 'base', 'fair', 'empire', 'capital', 'tokyo'];

// counts made inside the page before any of its code runs
const HOOKS = () => {
  const m = (window.__mem = { audio: 0, buffers: 0, textures: 0 });
  const A = window.AudioContext && AudioContext.prototype, B = window.BaseAudioContext && BaseAudioContext.prototype;
  const P = B || A;
  if (P) {
    const dec = P.decodeAudioData, cb = P.createBuffer;
    const add = (b) => { if (b && b.length) m.audio += b.length * b.numberOfChannels * 4; return b; };
    P.decodeAudioData = function (ab, ok, bad) {
      const r = dec.call(this, ab, ok && ((b) => ok(b)), bad);
      if (r && r.then) return r.then(add);
      return r;
    };
    P.createBuffer = function (...a) { return add(cb.apply(this, a)); };
  }
  for (const G of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!G) continue;
    const p = G.prototype, size = new WeakMap(), bound = new WeakMap();
    const cur = (gl) => { let b = bound.get(gl); if (!b) bound.set(gl, (b = {})); return b; };
    const bb = p.bindBuffer, bd = p.bufferData, db = p.deleteBuffer, bt = p.bindTexture, ti = p.texImage2D, ts = p.texStorage2D, t3 = p.texImage3D, ts3 = p.texStorage3D, dt = p.deleteTexture;
    p.bindBuffer = function (t, b) { cur(this)['b' + t] = b; return bb.call(this, t, b); };
    p.bufferData = function (t, d, ...r) {
      const b = cur(this)['b' + t], n = typeof d === 'number' ? d : d ? d.byteLength : 0;
      if (b) { m.buffers += n - (size.get(b) || 0); size.set(b, n); }
      return bd.call(this, t, d, ...r);
    };
    p.deleteBuffer = function (b) { if (b && size.has(b)) { m.buffers -= size.get(b); size.delete(b); } return db.call(this, b); };
    p.bindTexture = function (t, x) { cur(this)['t' + t] = x; return bt.call(this, t, x); };
    const texAdd = (gl, t, n) => { const x = cur(gl)['t' + t]; if (!x) return; const o = size.get(x) || 0; m.textures += n - o; size.set(x, n); };
    p.texImage2D = function (t, lvl, fmt, a, b, ...r) {
      if (lvl === 0) { const w = typeof a === 'number' ? a : (a && (a.width || a.videoWidth)) || 0, h = typeof a === 'number' ? b : (a && (a.height || a.videoHeight)) || 0; const face = t >= 0x8515 && t <= 0x851a ? 6 : 1; texAdd(this, t >= 0x8515 && t <= 0x851a ? 0x8513 : t, w * h * 4 * face); }
      return ti.call(this, t, lvl, fmt, a, b, ...r);
    };
    if (ts) p.texStorage2D = function (t, l, f, w, h) { texAdd(this, t, w * h * 4 * (t === 0x8513 ? 6 : 1)); return ts.call(this, t, l, f, w, h); };
    if (t3) p.texImage3D = function (t, lvl, f, w, h, d, ...r) { if (lvl === 0) texAdd(this, t, w * h * d * 4); return t3.call(this, t, lvl, f, w, h, d, ...r); };
    if (ts3) p.texStorage3D = function (t, l, f, w, h, d) { texAdd(this, t, w * h * d * 4); return ts3.call(this, t, l, f, w, h, d); };
    p.deleteTexture = function (x) { if (x && size.has(x)) { m.textures -= size.get(x); size.delete(x); } return dt.call(this, x); };
  }
};

// --gpu: the machine's own graphics card (a Mac's Apple GPU) instead of the software renderer; --headed: in a window
const browser = await chromium.launch({ headless: !HEADED, args: GPU || HEADED ? ['--ignore-gpu-blocklist', '--enable-gpu'] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
if (!JSON_OUT && (GPU || HEADED)) { const p = await browser.newPage(); console.log('renderer:', await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g && g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'none'; })); await p.close(); }
const rows = [];
for (const id of MAPS) {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' });
  await ctx.addInitScript(HOOKS);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  let bytes = 0; page.on('response', async (r) => { try { const h = await r.headerValue('content-length'); bytes += h ? +h : 0; } catch (e) { /* gone */ } });
  const errs = []; page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 120)));
  const t0 = Date.now();
  await page.goto(URL0 + (URL0.includes('?') ? '&' : '?') + 'map=' + id + '&report=0', { waitUntil: 'commit' });
  await page.waitForFunction(() => { try { const t = JSON.parse(localStorage.getItem('ad-load-ms') || '{}'); return t.page > 0 && t.build > 0 && t.build !== 3000; } catch (e) { return false; } }, null, { timeout: 600000, polling: 250 });
  const wall = Date.now() - t0;
  const took = await page.evaluate(() => JSON.parse(localStorage.getItem('ad-load-ms')));
  // a tap, so the AudioContext starts and the sounds decode, then let it settle
  await page.mouse.click(10, 10).catch(() => {});
  await page.waitForTimeout(5000 * Math.max(1, CPU / 2));
  await cdp.send('HeapProfiler.collectGarbage');
  const hu = await cdp.send('Runtime.getHeapUsage'), heap = hu.usedSize, arrays = hu.backingStorageSize || 0;
  const mem = await page.evaluate(() => window.__mem);
  const row = { map: id, page: took.page, build: took.build, wall, heapMB: +(heap / 1048576).toFixed(1), arraysMB: +(arrays / 1048576).toFixed(1), audioMB: +(mem.audio / 1048576).toFixed(1), gpuMB: +((mem.buffers + mem.textures) / 1048576).toFixed(1), buffersMB: +(mem.buffers / 1048576).toFixed(1), texturesMB: +(mem.textures / 1048576).toFixed(1), netKB: Math.round(bytes / 1024), errors: errs.length };
  rows.push(row);
  if (!JSON_OUT) console.log(Object.entries(row).map(([k, v]) => k + ' ' + v).join('  ') + (errs.length ? '  first error: ' + errs[0] : ''));
  await ctx.close();
}
await browser.close();
if (JSON_OUT) console.log(JSON.stringify(rows, null, 1));
