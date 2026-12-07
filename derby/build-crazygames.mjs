#!/usr/bin/env node
// The CrazyGames build: `node derby/build-crazygames.mjs` writes derby/dist/crazygames/ and derby/dist/crazygames.zip
// (the zip is what their upload page takes; index.html at its top). The Fly site and its build are not changed by it.
//   index.html     the host: loads the CrazyGames SDK (v3), starts it once, and shows the game in a frame, handing it the
//                  SDK's handle as window.mmCG (the shape Monster Mayhem's host gives, read by src/cg.js and derby/src/cgame.js)
//   game.html      the game (the served build, made with CG=1: derby/src/cgame.js), which loads itself again in the frame
//                  for each map, so the SDK is not started again
//   sfx/, stages/  its sounds and stage pictures, by relative paths only (CrazyGames forbids addresses starting with '/')
// Online rounds go to our Fly server (AD_SERVER, or CG_SERVER to point a test at another one).
// To try it: serve the folder on localhost (CrazyGames' SDK runs in its local mode there: no real ads, a note instead),
// for example `npx http-server derby/dist/crazygames -p 8090`, then open http://localhost:8090/ ; ?useLocalSdk=true
// does the same on another host name. Their QA tool, after an upload, is the real check.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(here, 'dist', 'crazygames-build') + '/', OUT = path.join(here, 'dist', 'crazygames'), ZIP = path.join(here, 'dist', 'crazygames.zip');
const SERVER = process.env.CG_SERVER || 'wss://auto-destruction.fly.dev/ws';

// the game, built with CG=1 into a folder of its own
execFileSync(process.execPath, [path.join(here, 'build.mjs')], { stdio: 'inherit', env: { ...process.env, CG: '1', AD_SERVER: SERVER, AD_OUT: 'dist/crazygames-build/', NOCOMPRESS: '1' } });

rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
// game.html: the served page, told before anything else runs that it is the CrazyGames build, and given the host's handle
const game = readFileSync(TMP + 'web/index.html', 'utf8').replace('<head>\n', '<head>\n<script>window.__AD_CG__ = 1; try { if (window.parent !== window && window.parent.mmCG) window.mmCG = window.parent.mmCG; } catch (e) { /* not our host */ }</script>\n');
if (/(?:src|href)=["']\/(?!\/)/.test(game)) console.warn('game.html still has an address starting with /');
writeFileSync(path.join(OUT, 'game.html'), game);
for (const d of ['sfx', 'stages']) if (existsSync(TMP + 'web/' + d)) cpSync(TMP + 'web/' + d, path.join(OUT, d), { recursive: true, filter: (f) => !/\.(br|gz)$/.test(f) });

// index.html: the host
writeFileSync(path.join(OUT, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><title>Auto Destruction</title>
<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>
<style>html,body{margin:0;height:100%;background:#1a1c20;overflow:hidden;overscroll-behavior:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
iframe{position:fixed;inset:0;width:100%;height:100%;border:0;display:block;background:#1a1c20}
#wait{position:fixed;inset:0;display:grid;place-items:center;color:#c8ccd4;font:700 18px/1.2 system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase}#wait[hidden]{display:none}</style></head>
<body><div id="wait">Loading…</div><script>
// the CrazyGames SDK, started once here; the game (game.html, in the frame) reads it as window.mmCG (src/cg.js)
(() => {
  const SDK = window.CrazyGames && window.CrazyGames.SDK;
  const C = window.mmCG = { on: false, sdk: null, env: 'none', device: null, user: null, server: ${JSON.stringify(SERVER.replace(/\/ws$/, ''))},
    settings: { muteAudio: false }, playing: false, loadingOn: false, listeners: [] };
  const call = (f) => { if (!C.on) return; try { f(C.sdk); } catch (e) { console.warn('CrazyGames SDK', e); } };
  C.muted = () => !!(C.settings && C.settings.muteAudio);
  C.onSettings = (fn) => { C.listeners.push(fn); };
  // a map change loads game.html again in the frame, and a listener kept here from the page before would keep that whole
  // page alive (its world, meshes, sounds): each page takes its own back as it leaves (cgame.js forget), and any left
  // over are dropped once the next page is up (onload below)
  C.forget = () => { C.listeners = []; };
  // gameplay and loading are told once per change (the game says it every frame)
  C.gameplay = (on) => { on = !!on; if (on === C.playing) return; C.playing = on; call((s) => (on ? s.game.gameplayStart() : s.game.gameplayStop())); };
  C.loading = (on) => { on = !!on; if (on === C.loadingOn) return; C.loadingOn = on; call((s) => (on ? s.game.loadingStart() : s.game.loadingStop())); };
  C.happy = () => call((s) => s.game.happytime());
  // Online with Friends (derby/src/cgame.js cgRoom): the friends' room the player is in, told once per change; leftRoom
  // only when one was said
  C.inRoom = '';
  C.invite = (params) => { let u = ''; call((s) => { u = s.game.inviteLink(params); }); return u; };
  C.inviteParam = (k) => { let v = null; call((s) => { v = s.game.getInviteParam(k); }); return v; };
  C.room = (o) => { const k = JSON.stringify(o); if (k === C.inRoom) return; C.inRoom = k; call((s) => { if (s.game.updateRoom) s.game.updateRoom(o); }); };
  C.leftRoom = () => { if (!C.inRoom) return; C.inRoom = ''; call((s) => { if (s.game.leftRoom) s.game.leftRoom(); }); };
  // a video ad: cb.started() when it starts, cb.done(played) when it is over, played or not (no fill, too soon, an error)
  C.ad = (type, cb) => {
    let over = false; const done = (ok) => { if (over) return; over = true; try { cb.done && cb.done(ok); } catch (e) { /* the frame went */ } };
    if (!C.on) { done(false); return; }
    try { C.sdk.ad.requestAd(type, { adStarted: () => { try { cb.started && cb.started(); } catch (e) { /* the frame went */ } }, adFinished: () => done(true), adError: () => done(false) }); } catch (e) { done(false); }
  };
  C.ready = (async () => {
    if (!SDK) return;
    try { await SDK.init(); } catch (e) { console.warn('CrazyGames SDK init', e); return; }
    C.env = SDK.environment; if (C.env === 'disabled') return;
    C.sdk = SDK; C.on = true;
    try { const si = SDK.user.systemInfo; C.device = (si && si.device && si.device.type) || null; C.app = (si && si.applicationType) || null; } catch (e) { /* touch detection then */ }
    try { C.settings = { ...SDK.game.settings }; } catch (e) { /* defaults */ }
    try { SDK.game.addSettingsChangeListener((s) => { C.settings = { ...s }; for (const f of C.listeners.slice()) { try { f(C.settings); } catch (e) { /* a page gone */ } } }); } catch (e) { /* none */ }
    try { if (SDK.user.isUserAccountAvailable) C.user = await SDK.user.getUser(); } catch (e) { C.user = null; }
    // logging in or out on CrazyGames: the game starts again with that player
    try { SDK.user.addAuthListener((u) => { C.user = u || null; const f = document.querySelector('iframe'); if (f) f.src = 'game.html'; }); } catch (e) { /* no accounts here */ }
    C.loading(true);
  })();
  // the game's address in the frame, for a friends' room: its lobby (?map=<map>&room=<code>)
  const ROOM = /^[A-Za-z]{4}$/, MAPID = /^[a-z]{2,16}$/;
  const roomPage = (room, map) => '?map=' + (MAPID.test(map || '') ? map : 'arena') + '&room=' + room.toUpperCase();
  // A refresh of the CrazyGames page starts this page again with no address of its own, so a player in a friends' room
  // (its lobby or one of its rounds) is remembered in this tab for as long as the server keeps a room nobody is in
  // (relay.mjs FRIENDS_KEEP, 10 minutes), and comes back to it. Anywhere else (home, solo, quick rounds) forgets it.
  const KEEP = 600000;
  const inFriends = (q) => /[?&]room=[A-Za-z]{4}(&|$)/.test(q) || (/[?&]r=[A-Za-z]{4}(&|$)/.test(q) && !/[?&]quick=1/.test(q));
  // (read on each page load, each time the game says its room, and on the way out; only a page load in no room, or
  // leaving the room, forgets it: on the way out the frame may already show nothing)
  const keep = (load) => { try { const q = frame && frame.contentWindow.location.search;
    if (typeof q === 'string' && inFriends(q)) sessionStorage.adCgRoom = JSON.stringify({ q, at: Date.now() }); else if (load) sessionStorage.removeItem('adCgRoom'); } catch (e) { /* not ours */ } };
  const kept = () => { try { const k = JSON.parse(sessionStorage.adCgRoom || 'null'); return k && typeof k.q === 'string' && Date.now() - k.at < KEEP && inFriends(k.q) && /^[?][A-Za-z0-9_=&.-]*$/.test(k.q) ? k.q : null; } catch (e) { return null; } };
  addEventListener('pagehide', () => keep(false));
  const said = C.room; C.room = (o) => { said(o); keep(false); };
  const left = C.leftRoom; C.leftRoom = () => { left(); try { sessionStorage.removeItem('adCgRoom'); } catch (e) { /* none */ } };
  let frame = null;
  const show = (q) => { if (frame) { frame.src = 'game.html' + q; return; }
    const f = frame = document.createElement('iframe');
    f.allow = 'autoplay; screen-wake-lock; gamepad; clipboard-write';
    f.src = 'game.html' + q;
    f.addEventListener('load', () => {
      try { const P = f.contentWindow.Function.prototype; C.listeners = C.listeners.filter((fn) => Object.getPrototypeOf(fn) === P); } catch (e) { C.listeners = []; }
      keep(true);
      try { f.contentWindow.focus(); } catch (e) { /* not ours */ } document.getElementById('wait').hidden = true; });
    document.body.appendChild(f);
  };
  C.ready.then(() => {
    // a friend's invite link (C.invite({ room, map })), or their Join button, opens that friends' room
    const room = C.inviteParam('room'), map = C.inviteParam('map');
    // and so does a join while the game is already open (an invite notification, the friends list): the page in the frame
    // goes (its own pagehide lets it go, derby/src/leave.js), and the room's lobby loads
    if (C.on) try { C.sdk.game.addJoinRoomListener((p) => { const r = p && p.room; if (r && ROOM.test(r)) show(roomPage(r, p.map)); }); } catch (e) { /* none */ }
    // a party leader starting the game from CrazyGames (isInstantMultiplayer): straight into a new friends' room
    let instant = false; try { instant = C.on && !!C.sdk.game.isInstantMultiplayer; } catch (e) { instant = false; }
    show(room && ROOM.test(room) ? roomPage(room, map) : kept() || (instant ? '?map=arena&party=1' : location.search));
  });
})();
</script></body></html>
`);

// the zip for the upload page
rmSync(ZIP, { force: true });
execFileSync('zip', ['-qr9', ZIP, '.'], { cwd: OUT });
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(OUT), bytes = files.reduce((n, f) => n + statSync(f).size, 0);
rmSync(TMP, { recursive: true, force: true });
console.log(`built crazygames: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB (zip ${(statSync(ZIP).size / 1048576).toFixed(1)} MB), online rounds on ${SERVER}`);
