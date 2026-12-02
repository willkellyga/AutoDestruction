// The CrazyGames SDK, as the game sees it. The SDK itself is loaded and started by the CrazyGames host page
// (playtest/frames.mjs cgHostPage, written out by `python3 build.py crazygames`), which hands it to each screen as
// window.mmCG. Everywhere else (the playtest server, a test page, a one-file build) there is no mmCG and every call here
// does nothing, so the game behaves exactly as before.
const C = () => { try { const c = window.mmCG; return c && c.on ? c : null; } catch (e) { return null; } };

// on CrazyGames, with the SDK running
export const onCG = () => !!C();
// the page came from the CrazyGames build, even if the SDK is off (a local test of the folder): the playtest-only parts
// (Android full screen on the first tap, speed tests) stay off
export const cgBuild = () => { try { return !!window.mmCG; } catch (e) { return false; } };

// a round is being played (true) or not (menus, results, pause, the upgrade cards): CrazyGames' gameplayStart/Stop.
// The host only passes on a change, so this may be called every frame.
export function gameplay(on) { const c = C(); if (c) c.gameplay(on); }
// the city is being built (true) or ready (false): loadingStart/Stop
export function loading(on) { const c = C(); if (c) c.loading(on); }
export function happy() { const c = C(); if (c) c.happy(); }

// CrazyGames' muteAudio setting: it comes before the game's own volume
export const muted = () => { const c = C(); return !!(c && c.muted()); };
export function onSettings(fn) { const c = C(); if (c) c.onSettings(fn); }

// 'desktop' | 'tablet' | 'mobile' from CrazyGames' system info, or null off CrazyGames. CrazyGames asks that touch controls
// follow this and not touch detection.
export const device = () => { const c = C(); return (c && c.device) || null; };
// touch controls: CrazyGames' device type when there is one, else the page's own test (fallback())
export function touchDevice(fallback) { const d = device(); return d ? d !== 'desktop' : fallback(); }

// the online relay: on CrazyGames the page comes from their file server, so rounds go to our Fly server
export function socketUrl() {
  let server = ''; try { server = (window.mmCG && window.mmCG.server) || ''; } catch (e) { /* none */ }
  if (server) return (server.includes('://') ? server : 'wss://' + server) + '/ws';   // (a test may give ws://host:port)
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}

// the CrazyGames username, when the player is logged in (null for a guest or off CrazyGames)
export const userName = () => { const c = C(); return (c && c.user && c.user.username) || null; };

// A CrazyGames page on an iPhone, iPad or Android device (their app, or crazygames.com in a browser). Their page, its ads and the game share
// one web page process there, with one memory limit: in their iPhone app 2,048 MB, and 1,752 MB of it were already in use
// before the city started building (Will's iPhone 16 Pro, 2026-11-29; the Mac's Console showed it). So the game saves memory
// where it can on such a page: no monster on the main menu, the meshing worker started once loading is over, and so on.
// ?lowmem=1 or ?lowmem=0 forces it either way, for a test.
export function lowMem() {
  try {
    const q = /[?&]lowmem=([01])/.exec(location.search); if (q) return q[1] === '1';
    if (!C()) return false;
    const ua = navigator.userAgent || '';
    // Android phones and tablets too: six of the fourteen pages that died in the first two nights were on Android, five of
    // them while a city was being built, and none had these savings (crash breadcrumbs, 2026-11-30)
    return /iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  } catch (e) { return false; }
}
