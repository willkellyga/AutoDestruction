#!/usr/bin/env node
// Auto Destruction's online server: hands out the game page and runs the lobby and round relay (relay.mjs) at /ws.
//   node derby/build.mjs && node derby/server/server.mjs     (then open http://localhost:8080)
// On Fly.io (FLY.md at the repo root) it runs on one small always-on machine: the rooms live in its memory, so there must be one.
// It serves the game's folder, derby/dist/web (or $GAME_DIR), that derby/build.mjs writes: index.html at /, and the sounds
// in sfx/. How the browser keeps them:
//   index.html   no-cache with an ETag: the browser asks every time, and gets "not modified" until a new build lands
//   sfx/*, stages/*   named after their content (crunch-3f9a1c02be.mp3), so a name never changes what it holds: kept a year,
//                immutable, never asked about again; a changed sound is a new name the new page asks for
// Each file that gets smaller is sent zipped, Brotli for browsers that take it and gzip for the rest, from the copies the
// build made beside it (index.html.br, index.html.gz: derby/build.mjs). Nothing is compressed here: Monster Mayhem's
// 256 MB server was killed doing that at start-up. (A build without them, NOCOMPRESS=1, is sent as it is.) Also /healthz
// and /stats (counts only), the device reports (reports.mjs): POST /report from every game page, kept in
// $DATA_DIR/reports.jsonl, shown on /host (behind HOST_KEY on Fly.io), the crash breadcrumbs (crumbs.mjs): POST /crumb,
// kept as e:"crumb" lines in the rooms' event log, $DATA_DIR/events.jsonl (aggregate only, no GET route).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { attachRelay } from './relay.mjs';
import { makeReports } from './reports.mjs';
import { makeCrumbs } from './crumbs.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.GAME_DIR ? path.resolve(process.env.GAME_DIR) : path.join(here, '../dist/web');
const PORT = +process.env.PORT || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp' };
const SQUEEZE = new Set(['.html', '.wav']);

// the folder, read again when a new build lands (index.html's time changes): every file in memory with the zipped
// copies the build made (the page is about 3 MB, about 700 KB in Brotli; the sounds about 2.5 MB)
let site = { at: -1, files: null };
const maybe = (f) => { try { return fs.readFileSync(f); } catch (e) { return null; } };
function load(rel) {
  const full = path.join(DIR, rel), raw = fs.readFileSync(full), ext = path.extname(rel);
  const f = { raw, type: TYPES[ext] || 'application/octet-stream', tag: '"' + crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16) + '"', page: rel === 'index.html' };
  if (SQUEEZE.has(ext)) { f.br = maybe(full + '.br'); f.gz = maybe(full + '.gz'); }
  return f;
}
function files() {
  try {
    const at = fs.statSync(path.join(DIR, 'index.html')).mtimeMs;
    if (at !== site.at) {
      const m = new Map([['/', load('index.html')]]); m.set('/index.html', m.get('/'));
      for (const dir of ['sfx', 'stages']) {   // (the sounds, and the stage select's pictures)
        let names = []; try { names = fs.readdirSync(path.join(DIR, dir)); } catch (e) { /* a build without them */ }
        for (const n of names) if (/^[\w.-]+$/.test(n) && !/\.(br|gz)$/.test(n)) m.set('/' + dir + '/' + n, load(dir + '/' + n));
      }
      site = { at, files: m };
    }
  } catch (e) { return null; }
  return site.files;
}
files();
const stamp = (t) => console.log('  ' + new Date().toISOString().slice(11, 19) + '  ' + t);
const reports = makeReports({ dir: process.env.DATA_DIR || here, hostKey: process.env.HOST_KEY || '', isPublic: !!process.env.FLY_APP_NAME, log: stamp });
// What happened in the rooms (players coming and going and why, rounds starting and ending, the host handing over), one
// line each in $DATA_DIR/events.jsonl beside the reports (on Fly.io the volume at /data, so it outlives deploys). That
// log is how Monster Mayhem found its iPad reload loop. It is put aside as events-<time>.jsonl at 32 MB, the newest 5 kept.
const EVENTS_DIR = process.env.DATA_DIR || here, EVENTS = path.join(EVENTS_DIR, 'events.jsonl'), EVENTS_MAX = 32e6;
const BUILD = process.env.FLY_IMAGE_REF ? String(process.env.FLY_IMAGE_REF).split(':').pop().slice(-12) : 'local';
let evSize = 0, evFailed = false; try { evSize = fs.statSync(EVENTS).size; } catch (e) { /* none yet */ }
function keepEvent(obj) {
  const line = JSON.stringify(obj) + '\n';
  if (evSize + line.length > EVENTS_MAX) {
    try {
      fs.renameSync(EVENTS, path.join(EVENTS_DIR, 'events-' + new Date().toISOString().replace(/[:.]/g, '-') + '.jsonl'));
      const old = fs.readdirSync(EVENTS_DIR).filter((f) => /^events-.*\.jsonl$/.test(f)).sort();
      for (const f of old.slice(0, Math.max(0, old.length - 5))) fs.unlinkSync(path.join(EVENTS_DIR, f));
    } catch (e) { /* a lost line is better than a full disk */ }
    evSize = 0;
  }
  evSize += line.length;
  fs.appendFile(EVENTS, line, (err) => { if (err && !evFailed) { evFailed = true; stamp('Events are not being kept: ' + err.message); } });
}
keepEvent({ at: Date.now(), e: 'start', build: BUILD, release: process.env.FLY_MACHINE_VERSION || null, node: process.version });

const crumbs = makeCrumbs({ build: BUILD, keep: keepEvent });
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  if (reports.handle(req, res, url)) return;
  if (crumbs.handle(req, res, url)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (p === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (p === '/stats') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(relay.stats())); }
  const all = files();
  if (!all) { res.writeHead(503, { 'content-type': 'text/plain' }); return res.end('The game is not built yet: node derby/build.mjs'); }
  const f = all.get(p);
  if (!f) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
  const keep = f.page ? 'no-cache' : 'public, max-age=31536000, immutable';
  if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, { etag: f.tag, 'cache-control': keep }); return res.end(); }
  const take = req.headers['accept-encoding'] || '';
  const enc = f.br && /\bbr\b/.test(take) ? 'br' : f.gz && /\bgzip\b/.test(take) ? 'gzip' : null;
  const bytes = enc === 'br' ? f.br : enc === 'gzip' ? f.gz : f.raw;
  res.writeHead(200, { 'content-type': f.type, 'content-length': bytes.length, 'cache-control': keep, etag: f.tag, ...(f.br || f.gz ? { vary: 'accept-encoding' } : {}), ...(enc ? { 'content-encoding': enc } : {}) });
  return res.end(req.method === 'HEAD' ? undefined : bytes);
});
const relay = attachRelay(server, { log: stamp, event: (e, o) => keepEvent({ at: Date.now(), e, ...o }) });
server.listen(PORT, '0.0.0.0', () => console.log(`\nAuto Destruction online is running: http://localhost:${PORT}${files() ? '' : '   (no build yet: node derby/build.mjs)'}\n`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
