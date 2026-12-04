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
//   LOAD=1750: MB the host page holds before the game loads, standing in for the CrazyGames app's own site and ads, which
//     share the page process there (pose.mjs ballast). Then iOS asks for memory back as each map plays, and its readings
//     (less LOAD) give each map's size, and a kill shows a map that doesn't fit. After a kill the page is opened again
//     (from the first map); the run stops after 3 kills.
// Files: phone-<label>-reports.jsonl (every report), phone-<label>-syslog.txt (the phone's log), phone-<label>-summary.txt.
import fs from 'node:fs'; import path from 'node:path'; import { spawn, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url'; import { serveBuild, makeTally } from './pose.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.argv[2] || path.join(here, '..', 'dist', 'crazygames')), LABEL = process.argv[3] || 'phone';
const E = process.env, ROUNDS = +(E.ROUNDS || 7), START = E.START || 'arena', MAX = +(E.MAX || 300), LIMIT = +(E.LIMIT || 50);
const SAMPLE = +(E.SAMPLE || 10), WD = +(E.WD || 4444), POSE = E.POSE || 'app', OUT = path.resolve(E.OUT || '.'), LOAD = +(E.LOAD || 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); } catch (e) { return ''; } };
const stamp = () => new Date().toTimeString().slice(0, 8);
const say = (s) => console.log('  ' + stamp() + ' ' + s);
if (!fs.existsSync(path.join(DIR, 'index.html')) || !fs.existsSync(path.join(DIR, 'game.html'))) { console.log('no CrazyGames build in ' + DIR + ': run node derby/build-crazygames.mjs first'); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const UDID = E.UDID || sh('idevice_id -l').split('\n')[0] || '';
const kids = []; const stop = () => { for (const k of kids) try { k.kill(); } catch (e) { /* gone */ } };
process.on('exit', stop); process.on('SIGINT', () => process.exit(1));

// the build, posed as the CrazyGames iPhone app, and the reports map by map (pose.mjs)
const T = makeTally(say, path.join(OUT, `phone-${LABEL}-reports.jsonl`)), maps = T.maps;
const server = await serveBuild(DIR, { pose: POSE, port: +(E.PORT || 0), tally: T, load: LOAD });
const port = server.address().port;
say(`serving ${DIR} on 127.0.0.1:${port} (pose: ${POSE === 'app' ? 'the CrazyGames iPhone app' : 'a plain page'}${LOAD ? `, the host holding ${LOAD} MB first as the app's own` : ''})`);

// the phone's log: lines about memory and WebKit's page process to a file, a kill to the screen
const logPath = path.join(OUT, `phone-${LABEL}-syslog.txt`), logFile = fs.createWriteStream(logPath);
// a kill of the game's page (Safari's own page processes come and go all the time: those are not counted), e.g.
// "com.apple.WebKit.WebContent exceeded mem limit: ActiveHard 2048 MB (fatal) ... killed by jetsam reason per-process-limit"
const killed = new Set();   // page processes iOS killed (by pid), counted as they happen
let onKill = () => {};       // set below once Safari is under automation: open the page again
const held = new Map();   // map name -> the most the page held when iOS asked for memory back during it (res+swap, MB)
const KILL = /WebContent.*(exceeded mem limit[^(]*\(fatal\)|per-process-limit)|EXC_RESOURCE.*WebContent/i;
if (sh('which idevicesyslog')) {
  const sl = spawn('idevicesyslog', UDID ? ['-u', UDID] : []); kids.push(sl);
  let buf = '';
  sl.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1);
    if (/jetsam|memorystatus|WebContent|com\.apple\.WebKit|EXC_RESOURCE|highwater|memory limit|MemoryPressure|Memory pressure|footprint/i.test(l)) logFile.write(l + '\n');
    if (KILL.test(l) || /exceeded mem limit/i.test(l)) say('PHONE LOG ' + l.slice(0, 300));
    if (KILL.test(l)) { const pid = (/WebContent\D{0,4}(\d+)/.exec(l) || [])[1] || String(Date.now() >> 13); if (!killed.has(pid)) { killed.add(pid); onKill(); } }
    const rel = /WebContent.*Memory pressure relief.*res\+swap = (\d+)\//i.exec(l);
    if (rel) { const mb = Math.round(+rel[1] / 1048576), name = T.last ? T.last.map : 'loading', had = held.get(name) || 0; held.set(name, Math.max(had, mb)); if (mb >= had + 10) say(`page held ${mb} MB${LOAD ? ` (${mb - LOAD} less the app's ${LOAD})` : ''} | ${name}`); } } });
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
  const session = async () => { sid = (await wd('POST', '/session', { capabilities: { alwaysMatch: caps } })).sessionId; };
  try { await session(); } catch (e) { console.log('safaridriver could not open the phone\'s Safari: ' + e.message + '\n(is the phone unlocked, with Remote Automation on? or run with NOWD=1 and tap the link)'); process.exit(1); }
  say('Safari on the phone is under automation');
  // a killed page takes the automation session with it ("invalid session id"): then a new session opens the page
  const open = () => wd('POST', `/session/${sid}/url`, { url: LINK }).catch(async (e) => {
    if (!/invalid session|404/i.test(e.message)) return say('open: ' + e.message);
    say('Safari\'s automation session ended with the page: starting a new one');
    try { await session(); await wd('POST', `/session/${sid}/url`, { url: LINK }); } catch (e2) { say('open again: ' + e2.message); }
  });
  // pinggy's free warning page: press its button, for a minute after each opening, until the game reports
  const SCREEN = "const t = document.body ? document.body.innerText : ''; if (!/pinggy|about to visit|served for free/i.test(t)) return 'page';"
    + " const b = [...document.querySelectorAll('button, input[type=submit], input[type=button], a')].find((e) => /^\\s*(enter|continue|visit)/i.test(e.innerText || e.value || ''));"
    + " if (b) { b.click(); return 'pressed ' + (b.innerText || b.value || '').trim().slice(0, 30); } return 'warning page, no button';";
  const pass = async () => { for (let i = 0; i < 20 && !T.reports; i++) { await sleep(3000); const r = await wd('POST', `/session/${sid}/execute/sync`, { script: SCREEN, args: [] }).catch(() => ''); if (r && r !== 'page') say('tunnel warning page: ' + r); } };
  open(); pass();
  // after a kill, open the page again (it starts over from the first map)
  onKill = () => { if (killed.size < 3) setTimeout(() => { say(`page killed (${killed.size}): opening it again`); open(); }, 5000); };
  // the phone may not find the new name yet ("server can't be found"): open it again until the game reports
  (async () => { for (let i = 0; i < 4 && !T.reports; i++) { await sleep(45000); if (!T.reports) { say('no report from the page yet: opening it again'); open(); pass(); } } })();
}

// a line every SAMPLE s, until the last map's round is over (or LIMIT minutes)
const t0 = Date.now(); let overSince = 0;
while (Date.now() - t0 < LIMIT * 60000) {
  await sleep(SAMPLE * 1000);
  const r = T.last || {}; say(T.line());
  if (T.last && Date.now() - T.lastAt > 30000) say(`NO REPORT FOR ${Math.round((Date.now() - T.lastAt) / 1000)} s: loading the next map, or the page died`);
  // the last map: its round over, or played past MAX (soak.js then leaves it running, with no map to go on to)
  const lastMap = maps.size >= ROUNDS ? [...maps.values()].pop() : null;
  if (lastMap && lastMap.playAt && Date.now() - lastMap.playAt > (MAX + 20) * 1000) break;
  if (killed.size >= 3) { await sleep(5000); say('the page was killed 3 times: stopping'); break; }
  if (lastMap && r.state === 'over') { if (!overSince) overSince = Date.now(); else if (Date.now() - overSince > 15000) break; } else overSince = 0;
}

// leaving the page makes Safari log what its page process held ("Memory pressure relief"): open a blank page for that
if (wd && sid) { await wd('POST', `/session/${sid}/url`, { url: 'about:blank' }).catch(() => {}); await sleep(6000); await wd('DELETE', `/session/${sid}`).catch(() => {}); }
await sleep(1000); logFile.end(); T.end();

// the summary
const lines = [`${LABEL}: ${maps.size} map(s), ${T.reports} reports, ${T.crashes} reload(s) after a kill${LOAD ? `, the host holding ${LOAD} MB as the app's own` : ''} | ${new Date().toISOString()}`,
  ...T.table({ head: 'page held, most (res+swap MB)' + (LOAD ? ` / less the ${LOAD}` : ''), cell: (name) => (held.has(name) ? held.get(name) + (LOAD ? ' / ' + (held.get(name) - LOAD) : '') : '-') })];
const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n') : [];
const limit = log.filter((l) => /Memory Limits/i.test(l) && /WebContent/i.test(l)).pop();
const relief = log.filter((l) => /Memory pressure relief/i.test(l)).map((l) => { const m = /res\+swap = (\d+)\/(\d+)/.exec(l); return m ? Math.round(+m[1] / 1048576) : null; }).filter((v) => v != null);
const kills = log.filter((l) => KILL.test(l));
lines.push(`phone log: ${limit ? 'limit line: ' + limit.slice(-160) : 'no memory-limit line'} | page process held (res+swap, MB, each time iOS asked for memory back): ${relief.length ? relief.join(', ') + ' (most ' + Math.max(...relief) + ')' : 'no reading'} | kills ${kills.length}`);
for (const k of kills.slice(0, 5)) lines.push('  ' + k.slice(0, 300));
fs.writeFileSync(path.join(OUT, `phone-${LABEL}-summary.txt`), lines.join('\n') + '\n');
console.log('\n' + lines.join('\n') + `\nfiles: ${OUT}/phone-${LABEL}-{reports.jsonl,syslog.txt,summary.txt}`);
stop(); server.close(); process.exit(0);
