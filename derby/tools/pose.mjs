// Shared by phone.mjs (a real iPhone on a cable) and sim.mjs (the iPhone Simulator): serves the CrazyGames build
// (derby/dist/crazygames) with a stand-in for the CrazyGames SDK that answers as their iPhone app would, so the game runs
// in the host's frame with the settings it gets in their app (touch controls, low memory: lowmem.js), takes the game's own
// reports (report.js, with ?report=1) and the SDK's events, and adds them up map by map.
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';

// the CrazyGames SDK as their iPhone app hands it to a game: no account, sound on, a video ad that plays for 3 s
export const SDK = `<script>(function () {
  function beat(x) { try { navigator.sendBeacon('/log', JSON.stringify(x)); } catch (e) {} }
  var sl = [];
  window.CrazyGames = { SDK: { environment: 'crazygames', init: function () { beat({ sdk: 'init' }); return Promise.resolve(); },
    game: { settings: { muteAudio: false, disableChat: false }, addSettingsChangeListener: function (f) { sl.push(f); },
      gameplayStart: function () { beat({ sdk: 'gameplayStart' }); }, gameplayStop: function () { beat({ sdk: 'gameplayStop' }); },
      loadingStart: function () { beat({ sdk: 'loadingStart' }); }, loadingStop: function () { beat({ sdk: 'loadingStop' }); }, happytime: function () {} },
    ad: { requestAd: function (type, cb) { beat({ sdk: 'ad ' + type }); setTimeout(function () { cb.adStarted && cb.adStarted(); setTimeout(function () { cb.adFinished && cb.adFinished(); }, 3000); }, 200); } },
    user: { isUserAccountAvailable: false, systemInfo: { device: { type: 'mobile' }, applicationType: 'apple_store' }, addAuthListener: function () {} } } };
})();</script>`;
// The rest of the CrazyGames app's page process, which the game shares there: their site and ads held about 1,752 MB of the
// iPhone's 2,048 MB before Monster Destruction's game ran (MM's iPhone handoff, 2026-12-03). mb MB held by the host page
// before the game's frame loads, filled with numbers that don't compress (iOS counts compressed memory, so zeros are cheap).
export const ballast = (mb) => `<script>(function () {
  var t0 = performance.now(), keep = window.__ballast = [], x = 2463534242, CH = 32, err = '';
  try { for (var got = 0; got < ${+mb}; got += CH) { var a = new Uint32Array(CH * 262144); for (var i = 0; i < a.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; a[i] = x; } keep.push(a); } } catch (e) { err = ' ' + e; }
  try { navigator.sendBeacon('/log', JSON.stringify({ note: 'the host holds ' + keep.length * CH + ' of ${+mb} MB for the app (' + Math.round(performance.now() - t0) + ' ms)' + err })); } catch (e) {}
})();</script>`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };

// the build on 127.0.0.1 (port 0: any free one); pose 'app' puts the stand-in SDK in, 'web' leaves the game a plain page;
// load: MB the host holds first as the app's own (ballast above)
export async function serveBuild(DIR, { pose = 'app', port = 0, tally, load = 0 }) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && (u.pathname === '/report' || u.pathname === '/log')) {
      let b = ''; req.on('data', (c) => (b += c));
      req.on('end', () => { try { const j = JSON.parse(b); if (u.pathname === '/report') tally.onReport(j); else if (j.sdk) tally.onSdk(j.sdk); else if (j.note) tally.onNote(j.note); } catch (e) { /* not ours */ } res.writeHead(204); res.end(); });
      return;
    }
    const f = path.join(DIR, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(f);
    if (f === path.join(DIR, 'index.html')) {
      const s = body.toString(), tag = /<script src="https:\/\/sdk\.crazygames\.com[^>]*><\/script>/;
      if (!tag.test(s)) { res.writeHead(500); return res.end('the host page has changed: no CrazyGames SDK script to stand in for'); }
      body = Buffer.from(s.replace(tag, (load > 0 ? ballast(load) : '') + (pose === 'app' ? SDK : '')));
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return server;
}

// the reports and SDK events, map by map; say(line) prints, repPath keeps every report (JSON lines)
export function makeTally(say, repPath) {
  const t = { maps: new Map(), ready: [], last: null, lastAt: 0, reports: 0, crashes: 0, loadAt: 0 };
  const file = repPath ? fs.createWriteStream(repPath) : null;
  t.onReport = (r) => {
    t.reports++; t.last = r; t.lastAt = Date.now(); if (file) file.write(JSON.stringify({ at: new Date().toISOString(), ...r }) + '\n');
    let m = t.maps.get(r.map);
    if (!m) { m = { n: t.maps.size + 1, load: null, js: r.jsMs, fps: [], low: null, worst: 0, q: [], step: [], draw: [], errors: 0, crashed: 0, pauses: 0, screen: r.screen }; t.maps.set(r.map, m); say(`map ${m.n}: ${r.map} | JS check ${r.jsMs} ms (fast engine on: tens of ms; off: 1,000+) | screen ${r.screen} | https ${r.env && r.env.secure} | low memory ${r.env && r.env.lowmem} | in a frame ${r.env && r.env.framed}`); }
    if (r.crashed) { m.crashed++; t.crashes++; say(`PAGE RELOADED: the last visit ended without saying goodbye (iOS likely killed the page) | map ${r.map}`); }
    if (r.load && r.load.ready != null && m.load == null) m.load = r.load.ready;
    if (r.state === 'play' && !m.playAt) m.playAt = Date.now();
    if (r.state === 'play' && r.fps != null) { m.fps.push(r.fps); m.worst = Math.max(m.worst, r.worst || 0); if (r.stepMs != null) m.step.push(r.stepMs); if (r.drawMs != null) m.draw.push(r.drawMs); }
    if (r.fpsMin != null) m.low = r.fpsMin;
    if (m.q[m.q.length - 1] !== r.quality) m.q.push(r.quality);
    if (r.errors > m.errors) { m.errors = r.errors; say(`page error on ${r.map}: ${r.lastError}`); }
    m.pauses = Math.max(m.pauses, r.pauseCount || 0); m.last = r;
  };
  // loadingStart / loadingStop: from leaving one map (or the host starting) to the next one built, as CrazyGames counts it
  t.onNote = (what) => say('host page: ' + what);
  t.onSdk = (what) => {
    if (what === 'loadingStart') { t.loadAt = Date.now(); return; }
    if (what === 'loadingStop') { if (t.loadAt) { t.ready.push((Date.now() - t.loadAt) / 1000); say(`map ${t.ready.length} ready in ${t.ready[t.ready.length - 1].toFixed(1)} s (loadingStart to loadingStop)`); } t.loadAt = 0; return; }
    if (!/gameplay/.test(what)) say('CrazyGames SDK: ' + what);
  };
  t.line = () => { const r = t.last || {}, quiet = t.last ? Math.round((Date.now() - t.lastAt) / 1000) : '-';
    return `${r.map || 'loading'} ${r.state || ''} | ${r.fps != null ? r.fps + ' fps' : '-'} low ${r.fpsMin ?? '-'} slowest ${r.worst ?? '-'} ms q${r.quality ?? '-'} | game ${r.stepMs ?? '-'} draw ${r.drawMs ?? '-'} ms | ${r.tris ? Math.round(r.tris / 1000) + 'k tris' : ''} ${r.cars ?? ''} cars | report ${quiet} s ago`; };
  // the table, a line a map; more: { head, cell(name, m) } adds columns
  t.table = (more) => {
    const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    const avg = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : null);
    const lines = ['map | ready in (SDK loading) | first frame | JS check | fps median / lowest | slowest frame | quality steps | game / drawing ms | errors | pauses over 100 ms' + (more ? ' | ' + more.head : '')];
    for (const [name, m] of t.maps) lines.push(`${name} | ${t.ready[m.n - 1] != null ? t.ready[m.n - 1].toFixed(1) + ' s' : '-'} | ${m.load == null ? '-' : (m.load / 1000).toFixed(1) + ' s'} | ${m.js} ms | ${med(m.fps) ?? '-'} / ${m.low ?? '-'} | ${m.worst} ms | ${m.q.join('>')} | ${avg(m.step) ?? '-'} / ${avg(m.draw) ?? '-'} | ${m.errors}${m.errors ? ' (' + (m.last.lastError || '') + ')' : ''} | ${m.pauses}${m.crashed ? ' RELOADED ' + m.crashed + 'x' : ''}` + (more ? ' | ' + more.cell(name, m) : ''));
    return lines;
  };
  t.end = () => { if (file) file.end(); };
  return t;
}
