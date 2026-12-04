#!/usr/bin/env node
// Memory map by map in the iPhone Simulator's Safari (Xcode, on a Mac). It runs iOS's own WebKit as Mac processes, so
// macOS `footprint` can weigh its page process (WebContent: the game's JavaScript, typed arrays, DOM) and its graphics
// process (GPU: WebGL's buffers and textures, canvases). Adapted from Monster Mayhem's tools/mem/sim-mem.mjs.
// The Simulator has the Mac's memory and never kills a page for its size: this shows how big each map makes the page, not
// where an iPhone gives up. (Will's iPhone 16 Pro Max kills the page process at 2,048 MB, and in the CrazyGames app the
// game has about 300 MB of that: derby/tools/phone.mjs, 2026-12-04, found Empire City holding ~1,650 MB.)
// The build is served on localhost (the Simulator's Safari keeps its fast JavaScript there) and posed as the CrazyGames
// iPhone app (pose.mjs): in the host's frame, touch, low memory on. The page plays itself (soak.js) and reports here.
//   node derby/tools/sim.mjs [dir] [label]                 dir: the CrazyGames build (node derby/build-crazygames.mjs)
//   MAPS=arena,base,empire,fair,steel,capital,tokyo
//   FRESH=1 (default) each map on its own, Safari started afresh for each
//   FRESH=0 one page going from map to map as soak does (in soak's order, from the first of MAPS), as a player would:
//           shows whether a map's memory is let go when the next one loads
//   PLAY=90 (seconds of play a map) SAMPLE=5 SIM='iPhone 17 Pro' (a booted device is used if there is one) OUT=.
//   EXTRA='mw=0&...' adds to the page's address (to compare a switch)
//   DETAIL=1 keeps `footprint`'s full breakdown (by kind of memory) at each map's biggest reading
// Files: sim-<label>-reports.jsonl, sim-<label>-summary.txt, and with DETAIL sim-<label>-<map>-page.txt / -gpu.txt.
import fs from 'node:fs'; import path from 'node:path'; import { execSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { serveBuild, makeTally } from './pose.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.argv[2] || path.join(here, '..', 'dist', 'crazygames')), LABEL = process.argv[3] || 'sim';
const E = process.env, MAPS = (E.MAPS || 'arena,base,empire,fair,steel,capital,tokyo').split(',').map((s) => s.trim()).filter(Boolean);
const FRESH = E.FRESH !== '0', PLAY = +(E.PLAY || 90), SAMPLE = +(E.SAMPLE || 5), SIM = E.SIM || 'iPhone 17 Pro', OUT = path.resolve(E.OUT || '.'), DETAIL = E.DETAIL === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => { try { return execSync(c, { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); } catch (e) { return ''; } };
const say = (s) => console.log('  ' + new Date().toTimeString().slice(0, 8) + ' ' + s);
if (!fs.existsSync(path.join(DIR, 'game.html'))) { console.log('no CrazyGames build in ' + DIR + ': run node derby/build-crazygames.mjs first'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

const T = makeTally(say, path.join(OUT, `sim-${LABEL}-reports.jsonl`));
const server = await serveBuild(DIR, { tally: T });
const port = server.address().port;

// the Simulator's WebKit processes are Mac processes started from the iOS runtime
const simProcs = () => sh('ps -axo pid=,command=').split('\n').filter((l) => /CoreSimulator|SimRuntime|RuntimeRoot/.test(l) && /com\.apple\.WebKit\.(WebContent|GPU)/.test(l))
  .map((l) => { const m = l.trim().match(/^(\d+)\s+(.*)$/); return { pid: +m[1], kind: /WebKit\.GPU/.test(m[2]) ? 'gpu' : 'page' }; });
const MB = { K: 1 / 1024, M: 1, G: 1024 };
const foot = (pid) => { const t = sh('footprint -p ' + pid + ' 2>/dev/null'); const f = t.match(/phys_footprint:\s*([\d.]+)\s*([KMG])B/i); return { mb: f ? +f[1] * MB[f[2].toUpperCase()] : 0, text: t }; };
const simctl = (c) => sh('xcrun simctl ' + c);
if (!/\(Booted\)/.test(simctl('list devices booted'))) { say('booting ' + SIM); simctl(`boot "${SIM}"`); sh('open -a Simulator'); await sleep(20000); }
const device = (simctl('list devices booted').match(/^\s+(.+?) \([0-9A-F-]{36}\) \(Booted\)/m) || [])[1] || SIM;

// a map's memory: biggest readings, and the readings while playing
const mem = new Map();   // map name -> { page: [], gpu: [], pagePeak, gpuPeak }
let before = new Set();
// what was opened and when: until the new page's first report, samples are its loading (not the map reported last)
let opened = '', openedAt = 0;
const loadPeak = new Map();   // map id -> { page, gpu }: the most while it loaded, before its first report
function sample() {
  const loading = !T.last || T.lastAt < openedAt, name = loading ? (opened ? opened + ' loading' : 'loading') : T.last.map;
  const own = simProcs().filter((p) => !before.has(p.pid)), now = { page: 0, gpu: 0 }, texts = { page: [], gpu: [] };
  for (const p of own) { const f = foot(p.pid); now[p.kind] += f.mb; if (DETAIL) texts[p.kind].push(`pid ${p.pid}\n` + f.text); }
  let m = mem.get(name); if (!m) mem.set(name, (m = { page: [], gpu: [], pagePeak: 0, gpuPeak: 0 }));
  if (T.last && T.last.map === name && T.last.state === 'play') { m.page.push(now.page); m.gpu.push(now.gpu); }
  if (loading && opened) { const L = loadPeak.get(opened) || { page: 0, gpu: 0 }; L.page = Math.max(L.page, now.page); L.gpu = Math.max(L.gpu, now.gpu); loadPeak.set(opened, L); }
  for (const k of ['page', 'gpu']) if (now[k] > m[k + 'Peak']) { m[k + 'Peak'] = now[k]; if (DETAIL) fs.writeFileSync(path.join(OUT, `sim-${LABEL}-${name.replace(/\W+/g, '-').toLowerCase()}-${k}.txt`), texts[k].join('\n\n')); }
  say(`${loading ? name : T.line()} | page ${now.page.toFixed(0)} MB, graphics ${now.gpu.toFixed(0)} MB (${own.length} new WebKit processes)`);
}
const freshSafari = async () => { simctl('terminate booted com.apple.mobilesafari'); await sleep(2500); before = new Set(simProcs().map((p) => p.pid)); };
const opening = (id) => { opened = id; openedAt = Date.now(); };
const link = (id, n) => `http://localhost:${port}/?map=${id}&soak=${n}&soakmax=${PLAY}&report=1&perf=1${E.EXTRA ? '&' + E.EXTRA : ''}`;
console.log(`=== ${LABEL}: ${FRESH ? 'each map on its own' : 'one page, map to map'} (${MAPS.join(', ')}), ${PLAY} s of play a map, in the Simulator's Safari (${device})`);

// play until the map has been played PLAY s (or its round ends), at most PLAY + 180 s
async function playOut(isDone, limit) {
  const t0 = Date.now();
  while (Date.now() - t0 < limit * 1000) { await sleep(SAMPLE * 1000); sample(); if (isDone()) return; }
  say('time limit reached');
}
const played = (m) => m && m.playAt && (Date.now() - m.playAt > PLAY * 1000 || (T.last && T.last.state === 'over'));
if (FRESH) {
  for (const id of MAPS) {
    await freshSafari(); const had = T.maps.size;
    opening(id); simctl(`openurl booted "${link(id, 1)}"`); say('opened ' + id);
    await playOut(() => T.maps.size > had && played([...T.maps.values()].pop()), PLAY + 180);
  }
} else {
  await freshSafari();
  opening(MAPS[0]); simctl(`openurl booted "${link(MAPS[0], MAPS.length)}"`); say(`opened ${MAPS[0]}, then soak's order`);
  await playOut(() => T.maps.size >= MAPS.length && played([...T.maps.values()].pop()), MAPS.length * (PLAY + 120) + 120);
}
simctl('terminate booted com.apple.mobilesafari'); T.end();

const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)]); };
const lines = [`${LABEL}: ${device}, ${FRESH ? 'each map on its own' : 'one page, map to map'}, ${PLAY} s of play a map | ${new Date().toISOString()}`,
  ...T.table({ head: 'page MB in play / biggest | graphics MB in play / biggest | page / graphics MB while loading, biggest', cell: (name, tm) => { const m = mem.get(name), L = FRESH ? loadPeak.get(MAPS[tm.n - 1]) : (tm.n === 1 ? loadPeak.get(MAPS[0]) : null);
    return (m ? `${med(m.page) ?? '-'} / ${Math.round(m.pagePeak)} | ${med(m.gpu) ?? '-'} / ${Math.round(m.gpuPeak)}` : '- | -') + ' | ' + (L ? `${Math.round(L.page)} / ${Math.round(L.gpu)}` : '-'); } })];
fs.writeFileSync(path.join(OUT, `sim-${LABEL}-summary.txt`), lines.join('\n') + '\n');
console.log('\n' + lines.join('\n') + `\nfiles: ${OUT}/sim-${LABEL}-*`);
server.close(); process.exit(0);
