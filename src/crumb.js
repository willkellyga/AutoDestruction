// Breadcrumbs for a page that dies without a word: an iPhone or iPad shutting a page that used too much memory (the
// CrazyGames app's "The game ran out of memory and had to restart", 2026-11-29), where no error and no last report can be
// sent. Each step of loading and playing a city is written to this device's storage as it is reached, and the next page
// to open reads it: a page that neither left (pagehide, the game's own ways out) nor was put away (the app in the
// background) stopped at its last step.
//
// What is done with that: it is sent once to the Fly server's event log (POST /crumb, playtest/server.mjs), with a line
// when a city starts loading and one when a round has been played for 30 s, so the share of loads that die, and where,
// can be counted. It is not shown to the player (Will, 2026-11-29: not public facing). Nothing about the player is sent:
// no id, no name, no address. Only the step, the city and the kind of round, the build, and a coarse device class (phone,
// tablet or computer; iOS, Android or other; the CrazyGames app or a browser).
const KEY = 'mm-crumb';
const T0 = Date.now();
let cur = null;

const get = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* no storage: nothing kept */ } };
const word = (v) => String(v == null ? '' : v).replace(/[^\w:. %-]/g, '').slice(0, 24);

// phone | tablet | computer, ios | android | other, cg-app | cg-web | web
export function device() {
  let type = null, app = 'web';
  try { const c = window.mmCG; if (c) { app = c.on ? (c.app === 'apple_store' || c.app === 'google_play_store' ? 'cg-app' : 'cg-web') : 'cg-off'; type = c.device || null; } } catch (e) { /* not a browser */ }
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '', touch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  let dev = type === 'mobile' ? 'phone' : type === 'tablet' ? 'tablet' : type === 'desktop' ? 'computer' : null;
  if (!dev) { const s = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 800; dev = !touch ? 'computer' : s < 500 ? 'phone' : 'tablet'; }
  return { dev, os, app };
}

// the Fly server's /crumb: the page's own server, or on CrazyGames the one online rounds go to (window.mmCG.server).
// Says how it went: 'b' a beacon the browser took, 'f' the fetch after a beacon it would not take, '' not sent.
function send(body) {
  try {
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
    let url = '/crumb';
    const srv = window.mmCG && window.mmCG.server;
    if (srv) url = (srv.includes('://') ? srv.replace(/^ws/, 'http') : 'https://' + srv).replace(/\/+$/, '') + '/crumb';
    const text = JSON.stringify({ ...body, ...device() });
    // a beacon: plain text, so a CrazyGames page can send it to our server without asking first, and it goes even as the page closes
    if (navigator.sendBeacon && navigator.sendBeacon(url, text)) return 'b';
    fetch(url, { method: 'POST', body: text, keepalive: true, mode: 'no-cors' }).catch(() => {});
    return 'f';
  } catch (e) { /* counting must never get in the way */ }
  return '';
}
// Whether the last 'ok' went out (Will, 2026-11-30: his iPhone played a round in the CrazyGames app and no 'ok' came):
// kept apart from the page's breadcrumbs, which the home screen's own replace, and sent with the next city's 'start'
// line as `po`, so the event log can set the oks this device sent against the ok lines that arrived.
const OKK = 'mm-crumb-ok';

// The page before this one: if it stopped without leaving, it is sent, once. Any page may ask
// (the home screen through window.MMSave, the game page as it starts); the first to ask takes it.
export function checkLast() {
  const c = get(KEY);
  if (!c || c.end) return;
  const died = { ...c, end: c.hid ? 'away' : 'died', seen: Date.now() };
  put(KEY, died);
  send({ k: died.end, step: c.step, city: c.city, mode: c.mode, s: c.s, lvl: c.lvl, build: c.build });
}

// a page starts keeping breadcrumbs: what it is (city and kind of round for the game page; none for the home screen)
export function begin(o = {}) {
  if (cur) return;
  try { localStorage.removeItem('mm-crumb-last'); } catch (e) { /* none */ }   // (v16 kept one for Settings)
  checkLast();
  cur = { step: o.step || 'page', s: 0, city: word(o.city), mode: word(o.mode), build: word(o.build), t: T0 };
  put(KEY, cur);
  if (o.city) {
    const po = get(OKK); try { localStorage.removeItem(OKK); } catch (e) { /* none */ }
    send({ k: 'start', city: cur.city, mode: cur.mode, build: cur.build, po: po || undefined });
  }
  try {
    window.__mmCrumbLeft = () => end('left');   // the host page (playtest/frames.mjs) says so as it takes the frame away: iOS may not send pagehide then
    addEventListener('pagehide', () => end('left'));
    addEventListener('pageshow', (e) => { if (e.persisted && cur && cur.end === 'left') { cur.end = null; put(KEY, cur); } });
    document.addEventListener('visibilitychange', () => { if (!cur || cur.end) return; cur.hid = document.visibilityState === 'hidden' ? 1 : 0; put(KEY, cur); });
  } catch (e) { /* not a browser */ }
}
// a step reached (extra: the monster's level and such, kept with it)
export function crumb(step, extra) {
  if (!cur || cur.end) return;
  cur.step = word(step); cur.s = Math.round((Date.now() - T0) / 100) / 10;
  if (extra) for (const k in extra) cur[k] = typeof extra[k] === 'number' ? extra[k] : word(extra[k]);
  put(KEY, cur);
}
// a skin bought with coins (src/save.js buySkin, from the Store or the Monsters page): sent as 'buy' with the skin
// ('chompers:dragon') and its price, so the event log can count which skins players buy (Will, 2026-12-01). Like every
// line here, nothing about the player: only the skin, the price, the build and the coarse device class.
export function bought(skin, price) { send({ k: 'buy', skin: word(skin), coins: price, build: cur ? cur.build : undefined }); }
// a round played 30 s, or to its end: sent as 'ok' once
let okSent = false, leftSent = false;   // (a page brought back from the back-forward cache may leave again: one 'left' a page)
export function ok() { if (okSent || !cur) return; okSent = true; put(OKK, send({ k: 'ok', city: cur.city, mode: cur.mode, s: cur.s, lvl: cur.lvl, build: cur.build }) || 'x'); }
// the page is leaving by a way of its own. A city page left before its round counted says so ('left', with the step it
// had reached), so a start is followed by one of ok, left, died or away, and a load given up shows as such.
export function end(how = 'left') {
  if (!cur || cur.end) return; cur.end = how; put(KEY, cur);
  if (how === 'left' && !okSent && !leftSent && cur.city) leftSent = !!send({ k: 'left', step: cur.step, city: cur.city, mode: cur.mode, s: Math.round((Date.now() - T0) / 100) / 10, lvl: cur.lvl, build: cur.build });
}
