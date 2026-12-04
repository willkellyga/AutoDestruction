#!/usr/bin/env node
// Auto Destruction on a real iPhone on a cable, run from the Mac: the phone's own Safari, its own memory limit, its own log.
// Adapted from Monster Mayhem's tools/mem/phone-mem.mjs and page-pose.mjs (its iPhone tests of 2026-11-29 to 12-03).
//
// It serves the CrazyGames build (derby/dist/crazygames, from `node derby/build-crazygames.mjs`) from this Mac with a
// stand-in for the CrazyGames SDK that answers as their iPhone app would (device 'mobile', application 'apple_store'),
// so the game runs in the host's frame with the same settings as in their app (touch controls, low memory: lowmem.js).
// The page plays itself (?soak=N: soak.js, the game's own AI driving, round the seven start-card maps) and sends the
// game's own reports (report.js, every 3 s) to this server, which prints them and keeps them in a file.
//
// The phone has to load it over https: iOS 27 turns Safari's fast JavaScript off for a plain-http page from another
// machine (WebKit bug 324968), and everything runs ~50-80x slower. So the server goes out through a free tunnel.
//   TUNNEL=pinggy,cf (default; tried in turn): pinggy.io over the Mac's own ssh (no account; its free tier shows a
//     "you are about to visit" page first, pressed through below), or a Cloudflare quick tunnel (cloudflared; rate-limited
//     per day after heavy use, answers 429).
//   TUNNEL_URL=https://... with PORT=<port>: a tunnel started by hand (in Terminal) to 127.0.0.1:<port>.
// Safari on the phone is opened through safaridriver (the phone: Settings > Apps > Safari > Advanced > Web Inspector and
// Remote Automation on; the Mac: `safaridriver --enable` once). NOWD=1 opens nothing: it prints the link to tap instead.
// The phone's log (idevicesyslog, `brew install libimobiledevice`) is kept in a file: the page's memory limit, what it
// held when iOS asked for memory back, and a kill (Safari reloads a killed page: its report then says crashed).
// The phone must stay unlocked (Auto-Lock: Never) and plugged in.
//
//   node derby/tools/phone.mjs [dir] [label]
//   ROUNDS=7 (maps to play) START=arena (the first) MAX=300 (seconds a round may run before the next map) LIMIT=50 (minutes)
//   UDID=<idevice_id -l> WD=4444 (safaridriver's port) SAMPLE=10 (seconds between lines) OUT=<folder for the files>
//   POSE=app (default, the CrazyGames iPhone app) | web (no stand-in SDK: the game as a plain page in the frame)
// Files: phone-<label>-reports.jsonl (every report), phone-<label>-syslog.txt (the phone's log), phone-<label>-summary.txt.
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path'; import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.argv[2] || path.join(here, '..', 'dist', 'crazygames')), LABEL = process.argv[3] || 'phone';
const E = process.env, ROUNDS = +(E.ROUNDS || 7), START = E.START || 'arena', MAX = +(E.MAX || 300), LIMIT = +(E.LIMIT || 50);
const SAMPLE = +(E.SAMPLE || 10), WD = +(E.WD || 4444), POSE = E.POSE || 'app', OUT = path.resolve(E.OUT || '.');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch (e) { return ''; } };
const stamp = () => new Date().toTimeString().slice(0, 8);
const say = (s) => console.log('  ' + stamp() + ' ' + s);
if (!fs.existsSync(path.join(DIR, 'index.html')) || !fs.existsSync(path.join(DIR, 'game.html'))) { console.log('no CrazyGames build in ' + DIR + ': run node derby/build-crazygames.mjs first'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const UDID = E.UDID || sh('idevice_id -l').split('\n')[0] || '';
const kids = []; const stop = () => { for (const k of kids) try { k.kill(); } catch (e) { /* gone */ } };
process.on('exit', stop); process.on('SIGINT', () => process.exit(1));

// the CrazyGames SDK as their iPhone app hands it to a game: no account, sound on, a video ad that plays for 3 s
const SDK = `<script>(function () {
  function beat(x) { try { navigator.sendBeacon('/log', JSON.stringify(x)); } catch (e) {} }
  var sl = [];
  window.CrazyGames = { SDK: { environment: 'crazygames', init: function () { beat({ sdk: 'init' }); return Promise.resolve(); },
    game: { settings: { muteAudio: false, disableChat: false }, addSettingsChangeListener: function (f) { sl.push(f); },
      gameplayStart: function () { beat({ sdk: 'gameplayStart' }); }, gameplayStop: function () { beat({ sdk: 'gameplayStop' }); },
      loadingStart: function () { beat({ sdk: 'loadingStart' }); }, loadingStop: function () { beat({ sdk: 'loadingStop' }); }, happytime: function () {} },
    ad: { requestAd: function (type, cb) { beat({ sdk: 'ad ' + type }); setTimeout(function () { cb.adStarted && cb.adStarted(); setTimeout(function () { cb.adFinished && cb.adFinished(); }, 3000); }, 200); } },
    user: { isUserAccountAvailable: false, systemInfo: { device: { type: 'mobile' }, applicationType: 'apple_store' }, addAuthListener: function () {} } } };
})();</script>`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json' };

// what the reports say, map by map
const maps = new Map();   // map name -> { n, load, js, fps: [], low, worst, q: [], step: [], draw: [], errors, last, crashed, pauses, screen }
let last = null, lastAt = 0, reports = 0, crashes = 0;
const repFile = fs.createWriteStream(path.join(OUT, `phone-${LABEL}-reports.jsonl`));
function onReport(r) {
  reports++; last = r; lastAt = Date.now(); repFile.write(JSON.stringify({ at: new Date().toISOString(), ...r }) + '\n');
  let m = maps.get(r.map);
  if (!m) { m = { n: maps.size + 1, load: null, js: r.jsMs, fps: [], low: null, worst: 0, q: [], step: [], draw: [], errors: 0, crashed: 0, pauses: 0, screen: r.screen, lowmem: null }; maps.set(r.map, m); say(`map ${m.n}: ${r.map} | JS check ${r.jsMs} ms (fast engine on: tens of ms; off: 1,000+) | screen ${r.screen} | https ${r.env && r.env.secure} | low memory ${r.env && r.env.lowmem} | in a frame ${r.env && r.env.framed}`); }
  if (r.crashed) { m.crashed++; crashes++; say(`PAGE RELOADED: the last visit ended without saying goodbye (iOS likely killed the page) | map ${r.map}`); }
  if (r.load && r.load.ready != null && m.load == null) m.load = r.load.ready;
  if (r.state === 'play' && !m.playAt) m.playAt = Date.now();
  if (r.state === 'play' && r.fps != null) { m.fps.push(r.fps); m.worst = Math.max(m.worst, r.worst || 0); if (r.stepMs != null) m.step.push(r.stepMs); if (r.drawMs != null) m.draw.push(r.drawMs); }
  if (r.fpsMin != null) m.low = r.fpsMin;
  if (m.q[m.q.length - 1] !== r.quality) m.q.push(r.quality);
  if (r.errors > m.errors) { m.errors = r.errors; say(`page error on ${r.map}: ${r.lastError}`); }
  m.pauses = Math.max(m.pauses, r.pauseCount || 0); m.last = r;
}

// the SDK's loadingStart / loadingStop: from leaving one map (or the host starting) to the next one built, as CrazyGames counts it
const ready = []; let loadAt = 0;
function onSdk(what) {
  if (what === 'loadingStart') { loadAt = Date.now(); return; }
  if (what === 'loadingStop') { if (loadAt) { ready.push((Date.now() - loadAt) / 1000); say(`map ${ready.length} ready in ${ready[ready.length - 1].toFixed(1)} s (loadingStart to loadingStop)`); } loadAt = 0; return; }
  if (!/gameplay/.test(what)) say('CrazyGames SDK: ' + what);
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'POST' && (u.pathname === '/report' || u.pathname === '/log')) {
    let b = ''; req.on('data', (c) => (b += c));
    req.on('end', () => { try { const j = JSON.parse(b); if (u.pathname === '/report') onReport(j); else if (j.sdk) onSdk(j.sdk); } catch (e) { /* not ours */ } res.writeHead(204); res.end(); });
    return;
  }
  const f = path.join(DIR, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
  if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  let body = fs.readFileSync(f);
  if (f === path.join(DIR, 'index.html')) {
    const s = body.toString(), tag = /<script src="https:\/\/sdk\.crazygames\.com[^>]*><\/script>/;
    if (!tag.test(s)) throw new Error('the host page has changed: no CrazyGames SDK script to stand in for');
    body = Buffer.from(s.replace(tag, POSE === 'app' ? SDK : ''));
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body);
});
await new Promise((r) => server.listen(+(E.PORT || 0), '127.0.0.1', r));
const port = server.address().port;
say(`serving ${DIR} on 127.0.0.1:${port} (pose: ${POSE === 'app' ? 'the CrazyGames iPhone app' : 'a plain page'})`);

// the phone's log: lines about memory and WebKit's page process to a file, a kill to the screen
const logPath = path.join(OUT, `phone-${LABEL}-syslog.txt`), logFile = fs.createWriteStream(logPath);
if (sh('which idevicesyslog')) {
  const sl = spawn('idevicesyslog', UDID ? ['-u', UDID] : []); kids.push(sl);
  let buf = '';
  sl.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1);
    if (/jetsam|memorystatus|WebContent|com\.apple\.WebKit|EXC_RESOURCE|highwater|memory limit|MemoryPressure|Memory pressure|footprint/i.test(l)) logFile.write(l + '\n');
    if (/exceeded mem limit|EXC_RESOURCE|WebContent.*(crash|terminat)|per-process-limit/i.test(l)) say('PHONE LOG ' + l.slice(0, 300)); } });
} else say('no idevicesyslog: the phone log is not kept (brew install libimobiledevice)');

// a public https address
const KINDS = {
  cf: { re: /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/, run: () => {
    const bin = E.CLOUDFLARED || sh('which cloudflared') || [path.join(E.HOME || '', 'Projects/monster-mayhem-playtest/vendor/cloudflared')].find((p) => fs.existsSync(p));
    return bin ? spawn(bin, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + port]) : null; } },
  pinggy: { re: /https:\/\/[a-z0-9-]+\.(?:[a-z]\.free\.pinggy\.link|free\.pinggy\.net|run\.pinggy-free\.link)/, run: () => spawn('ssh', ['-T', '-p', '443', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-R', '0:127.0.0.1:' + port, 'a.pinggy.io']) },
  lhr: { re: /https:\/\/[a-z0-9.-]+\.lhr\.life/, run: () => spawn('ssh', ['-T', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ServerAliveInterval=30', '-o', 'ExitOnForwardFailure=yes', '-R', '80:127.0.0.1:' + port, 'nokey@localhost.run']) },
};
let tunnel = (E.TUNNEL_URL || '').replace(/\/+$/, '');
if (tunnel && !E.PORT) { console.log('TUNNEL_URL needs PORT, the port the tunnel goes to'); process.exit(1); }
for (const kind of tunnel ? [] : (E.TUNNEL || 'pinggy,cf').split(',')) {
  const k = KINDS[kind.trim()]; if (!k) { say('unknown TUNNEL ' + kind + ' (pinggy, cf or lhr)'); continue; }
  const c = k.run(); if (!c) { say(kind + ': not installed'); continue; }
  kids.push(c);
  tunnel = await new Promise((ok) => { let out = ''; const f = (d) => { out += d; const m = out.match(k.re); if (m) ok(m[0]); };
    c.stdout.on('data', f); c.stderr.on('data', f); c.on('exit', () => setTimeout(() => ok(''), 500));
    setTimeout(() => { if (!out.match(k.re)) say(kind + ' said: ' + out.slice(-500).replace(/\s+/g, ' ')); ok(''); }, 60000); });
  if (tunnel) { say('tunnel (' + kind + '): ' + tunnel); break; }
  say(kind + ': no address in 60 s'); try { c.kill(); } catch (e) { /* gone */ }
}
if (!tunnel) { console.log('no tunnel: start one by hand and run again with TUNNEL_URL=https://... PORT=' + port); process.exit(1); }
// a new name takes a while to exist everywhere: wait until this Mac can fetch through it, then a little longer
for (let i = 0; i < 30; i++) { try { const r = await fetch(tunnel + '/game.html', { method: 'HEAD' }); if (r.ok || r.status === 405) break; } catch (e) { /* not yet */ } await sleep(2000); }
await sleep(8000);
const LINK = `${tunnel}/?map=${START}&soak=${ROUNDS}&soakmax=${MAX}&report=1&perf=1`;
console.log(`=== ${LABEL}: ${ROUNDS} map(s) from ${START} on the iPhone ${UDID || '(not found by idevice_id)'}\n    ${LINK}`);

// Safari on the phone
let wd = null, sid = '';
if (E.NOWD === '1') say('open this on the phone in Safari (not an in-app browser), and press Enter on a warning page if one shows: ' + LINK);
else {
  const sd = spawn('safaridriver', ['-p', String(WD)]); kids.push(sd); await sleep(2500);
  wd = async (method, p, body) => { const r = await fetch('http://127.0.0.1:' + WD + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(method + ' ' + p + ' ' + r.status + ' ' + JSON.stringify(j).slice(0, 300)); return j.value; };
  const caps = { browserName: 'safari', platformName: 'iOS', 'safari:deviceType': 'iPhone' }; if (UDID) caps['safari:deviceUDID'] = UDID;
  try { sid = (await wd('POST', '/session', { capabilities: { alwaysMatch: caps } })).sessionId; } catch (e) { console.log('safaridriver could not open the phone\'s Safari: ' + e.message + '\n(is the phone unlocked, with Remote Automation on? or run with NOWD=1 and tap the link)'); process.exit(1); }
  say('Safari on the phone is under automation');
  const open = () => wd('POST', `/session/${sid}/url`, { url: LINK }).catch((e) => say('open: ' + e.message));
  // pinggy's free warning page: press its button, for a minute after each opening, until the game reports
  const SCREEN = "const t = document.body ? document.body.innerText : ''; if (!/pinggy|about to visit|served for free/i.test(t)) return 'page';"
    + " const b = [...document.querySelectorAll('button, input[type=submit], input[type=button], a')].find((e) => /^\\s*(enter|continue|visit)/i.test(e.innerText || e.value || ''));"
    + " if (b) { b.click(); return 'pressed ' + (b.innerText || b.value || '').trim().slice(0, 30); } return 'warning page, no button';";
  const pass = async () => { for (let i = 0; i < 20 && !reports; i++) { await sleep(3000); const r = await wd('POST', `/session/${sid}/execute/sync`, { script: SCREEN, args: [] }).catch(() => ''); if (r && r !== 'page') say('tunnel warning page: ' + r); } };
  open(); pass();
  // the phone may not find the new name yet ("server can't be found"): open it again until the game reports
  (async () => { for (let i = 0; i < 4 && !reports; i++) { await sleep(45000); if (!reports) { say('no report from the page yet: opening it again'); open(); pass(); } } })();
}

// a line every SAMPLE s, until the last map's round is over (or LIMIT minutes)
const t0 = Date.now(); let overSince = 0;
while (Date.now() - t0 < LIMIT * 60000) {
  await sleep(SAMPLE * 1000);
  const r = last || {}, quiet = last ? Math.round((Date.now() - lastAt) / 1000) : '-';
  say(`${r.map || 'loading'} ${r.state || ''} | ${r.fps != null ? r.fps + ' fps' : '-'} low ${r.fpsMin ?? '-'} slowest ${r.worst ?? '-'} ms q${r.quality ?? '-'} | game ${r.stepMs ?? '-'} draw ${r.drawMs ?? '-'} ms | ${r.tris ? Math.round(r.tris / 1000) + 'k tris' : ''} ${r.cars ?? ''} cars | report ${quiet} s ago`);
  if (last && Date.now() - lastAt > 30000) say(`NO REPORT FOR ${quiet} s: loading the next map, or the page died`);
  // the last map: its round over, or played past MAX (soak.js then leaves it running, with no map to go on to)
  const lastMap = maps.size >= ROUNDS ? [...maps.values()].pop() : null;
  if (lastMap && lastMap.playAt && Date.now() - lastMap.playAt > (MAX + 20) * 1000) break;
  if (lastMap && r.state === 'over') { if (!overSince) overSince = Date.now(); else if (Date.now() - overSince > 15000) break; } else overSince = 0;
}

// leaving the page makes Safari log what its page process held ("Memory pressure relief"): open a blank page for that
if (wd && sid) { await wd('POST', `/session/${sid}/url`, { url: 'about:blank' }).catch(() => {}); await sleep(6000); await wd('DELETE', `/session/${sid}`).catch(() => {}); }
await sleep(1000); logFile.end(); repFile.end();

// the summary
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const avg = (a) => (a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : null);
const lines = [`${LABEL}: ${maps.size} map(s), ${reports} reports, ${crashes} reload(s) after a kill | ${new Date().toISOString()}`,
  'map | ready in (SDK loading) | first frame | JS check | fps median / lowest | slowest frame | quality steps | game / drawing ms | errors | pauses over 100 ms'];
for (const [name, m] of maps) lines.push(`${name} | ${ready[m.n - 1] != null ? ready[m.n - 1].toFixed(1) + ' s' : '-'} | ${m.load == null ? '-' : (m.load / 1000).toFixed(1) + ' s'} | ${m.js} ms | ${med(m.fps) ?? '-'} / ${m.low ?? '-'} | ${m.worst} ms | ${m.q.join('>')} | ${avg(m.step) ?? '-'} / ${avg(m.draw) ?? '-'} | ${m.errors}${m.errors ? ' (' + (m.last.lastError || '') + ')' : ''} | ${m.pauses}${m.crashed ? ' | RELOADED ' + m.crashed + 'x' : ''}`);
const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n') : [];
const limit = log.filter((l) => /Memory Limits/i.test(l) && /WebContent/i.test(l)).pop();
const relief = log.filter((l) => /Memory pressure relief/i.test(l)).map((l) => { const m = /res\+swap = (\d+)\/(\d+)/.exec(l); return m ? Math.round(+m[1] / 1048576) : null; }).filter((v) => v != null);
const kills = log.filter((l) => /exceeded mem limit|EXC_RESOURCE|per-process-limit/i.test(l));
lines.push(`phone log: ${limit ? 'limit line: ' + limit.slice(-160) : 'no memory-limit line'} | page process held (res+swap, MB, each time iOS asked for memory back): ${relief.length ? relief.join(', ') + ' (most ' + Math.max(...relief) + ')' : 'no reading'} | kills ${kills.length}`);
for (const k of kills.slice(0, 5)) lines.push('  ' + k.slice(0, 300));
fs.writeFileSync(path.join(OUT, `phone-${LABEL}-summary.txt`), lines.join('\n') + '\n');
console.log('\n' + lines.join('\n') + `\nfiles: ${OUT}/phone-${LABEL}-{reports.jsonl,syslog.txt,summary.txt}`);
stop(); server.close(); process.exit(0);
