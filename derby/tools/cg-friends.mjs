// CrazyGames "Online with Friends" (derby/src/cgame.js cgRoom, the host page in derby/build-crazygames.mjs), checked in a
// headless browser with a stand-in SDK and a local relay in place of the Fly server:
//   a party leader (isInstantMultiplayer) lands in a new friends' room, and CrazyGames is told (updateRoom);
//   Copy link gives CrazyGames' invite link; a friend opening it lands in the same room;
//   a join while the game is already open (their join-room listener) opens the room;
//   a refresh of the CrazyGames page goes back to the room; Leave tells CrazyGames (leftRoom);
//   the host starts a round: both go into it, and its end brings them back to the same room.
// Run: CG_SERVER=ws://127.0.0.1:18931/ws node derby/build-crazygames.mjs && node derby/tools/cg-friends.mjs
// (the port must match: PORT=18931 by default)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(here, '../dist/crazygames'), PORT = +process.env.PORT || 18931;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.json': 'application/json' };
const files = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), f = path.join(DIR, decodeURIComponent(u.pathname) === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!f.startsWith(DIR) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0);
const BASE = 'http://127.0.0.1:' + files.address().port + '/';
const relay = spawn(process.execPath, [path.resolve(here, '../server/server.mjs')], { env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync('/tmp/adcg-') }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1500));

// the stand-in SDK: what the game calls is logged in window.__cgLog; the join-room listener is kept as window.__cgJoin
const sdk = (instant, invite) => `(() => {
  const log = window.__cgLog = [];
  window.CrazyGames = { SDK: { environment: 'crazygames', init: async () => { log.push('init'); },
    ad: { requestAd: (t, cb) => { cb.adError && cb.adError('none'); } },
    game: { loadingStart() {}, loadingStop() {}, gameplayStart() {}, gameplayStop() {}, happytime() {}, settings: { muteAudio: false }, addSettingsChangeListener() {},
      isInstantMultiplayer: ${instant}, inviteParams: ${JSON.stringify(invite)}, getInviteParam: (k) => (${JSON.stringify(invite)} || {})[k] || null,
      inviteLink: (p) => { log.push('inviteLink'); return 'https://www.crazygames.com/game/auto-destruction?room=' + p.room + '&map=' + p.map; },
      addJoinRoomListener: (f) => { window.__cgJoin = f; }, updateRoom: (o) => log.push('updateRoom:' + JSON.stringify(o)), leftRoom: () => log.push('leftRoom') },
    user: { isUserAccountAvailable: false, systemInfo: { device: { type: 'desktop' } }, getUser: async () => null, addAuthListener() {} } } };
})();`;
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
let n = 0;
async function open(instant, invite) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  await page.route('https://sdk.crazygames.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: sdk(instant, invite) }));
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
  page.tag = 'p' + (++n);
  await page.goto(BASE + 'index.html');
  return page;
}
const game = (page) => page.frames().find((f) => /game\.html/.test(f.url()));
const q = (page) => { const g = game(page); return g ? new URL(g.url()).searchParams : new URLSearchParams(); };
let fails = 0; const ok = (c, w) => { console.log((c ? 'ok: ' : 'FAIL: ') + w); if (!c) fails++; };
const until = async (fn, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } await new Promise((r) => setTimeout(r, 300)); } return null; };
// the code of the friends' room this page's lobby shows, once it is up
// (each game page is held still once up, window.__hold: three pages drawing in a software renderer starve each other)
const roomOf = (page) => until(async () => { const g = game(page); return g && g.evaluate(() => { if (window.__derby) window.__hold = true; const L = window.__lobby, s = L && L.state; return s && s.room.kind === 'friends' && !document.getElementById('lobby').hidden ? s.room.code : ''; }); });
const log = (page) => page.evaluate(() => window.__cgLog.slice());

// the party leader
const lead = await open(true, null);
const code = await roomOf(lead);
ok(/^[A-Z]{4}$/.test(code || ''), 'the party leader is in a new friends’ room: ' + code);
ok(q(lead).get('room') === code && !q(lead).get('party'), 'its address is the room’s (a reload comes back to it): ' + game(lead).url().split('?')[1]);
const said = (await log(lead)).filter((x) => x.startsWith('updateRoom'));
ok(said.some((x) => x.includes('"roomId":"' + code + '"') && x.includes('"isJoinable":true') && x.includes('"room":"' + code + '"')), 'CrazyGames told about the room: ' + said.join(' '));
// Copy link
await game(lead).evaluate(() => document.getElementById('lb-copy').click());
const link = await until(() => game(lead).evaluate(() => { const b = document.getElementById('lb-link'); return b && !b.hidden && b.value; }), 5000);
ok(link === 'https://www.crazygames.com/game/auto-destruction?room=' + code + '&map=arena', 'Copy link shows CrazyGames’ invite link: ' + link);
// a friend from the invite
const friend = await open(false, { room: code, map: 'arena' });
const fcode = await roomOf(friend);
ok(fcode === code, 'the invited friend lands in the same room: ' + fcode);
const two = await until(() => game(lead).evaluate(() => (window.__lobby.state || { players: [] }).players.length === 2), 20000);
ok(!!two, 'the leader sees the friend in the room');
// a third player with the game already open on the home screen, then a join from CrazyGames (their join-room listener)
const third = await open(false, null);
await until(async () => game(third) && game(third).evaluate(() => !!window.__derby && (window.__hold = true)));
ok(!q(third).get('room'), 'a player who just opened the game is in no room');
await third.evaluate((c) => window.__cgJoin({ room: c, map: 'arena' }), code);
const tcode = await roomOf(third);
ok(tcode === code, 'a join from CrazyGames while playing opens the room: ' + tcode);
// the leader refreshes the CrazyGames page
await lead.reload({ waitUntil: 'commit' });
const again = await roomOf(lead);
ok(again === code, 'the leader refreshed the page: back in the same room: ' + again);
// the third leaves: CrazyGames is told
await game(third).evaluate(() => document.getElementById('lb-leave').click());
await new Promise((r) => setTimeout(r, 500));
ok((await log(third)).includes('leftRoom'), 'Leave tells CrazyGames (leftRoom)');
// a round: the host starts it, both load into it, and the room is still said on the round page
await until(() => game(lead).evaluate(() => (window.__lobby.state || { players: [] }).players.length === 2), 20000);
await game(lead).evaluate(() => document.getElementById('lb-start').click());
const inRound = await until(async () => q(lead).get('mp') && q(friend).get('mp') && q(lead).get('r') === code && q(friend).get('r') === code);
ok(!!inRound, 'the host starts a round: both are in it, with the room’s code');
await new Promise((r) => setTimeout(r, 1000));
ok(!(await log(lead)).includes('leftRoom'), 'the round is still the room on CrazyGames (no leftRoom)');
// back to the lobby, as the results card's button does
const back = await until(() => game(friend).evaluate(() => { const N = window.__derby && window.__derby.net; return N ? N.lobby() : ''; }));
ok(/[?&]room=/.test(back || '') && back.includes(code), 'the round’s way back is the same room: ' + back);
const errs = [lead, friend, third].flatMap((p) => p.errors.map((e) => p.tag + ': ' + e));
ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await browser.close(); files.close(); relay.kill();
process.exit(fails ? 1 : 0);
