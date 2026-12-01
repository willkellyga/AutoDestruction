// Crash breadcrumbs (Monster Mayhem's POST /crumb, 2026-11-29): each game page sends a small line for each start, ok,
// left, died and away (derby/src/page.html says what each one means). They go into the rooms' event log as e:"crumb"
// lines, with this server's build, so died / start can be split by build, device and step (derby/tools/crumbs.mjs).
// Nothing personal is kept: every field is checked against a short list of plain values, and anything else is
// dropped. There is no way to read them back over the web (Will's rule for Monster Mayhem: aggregate only, nothing public).
const KINDS = new Set(['start', 'ok', 'left', 'died', 'away']);
const word = (v, n) => typeof v === 'string' && /^[a-z0-9 _-]{1,24}$/i.test(v) ? v.slice(0, n) : undefined;
const pick = (v, set) => set.includes(v) ? v : undefined;

export function makeCrumbs({ build = 'local', keep, perMinute = 60 }) {
  // a few lines a minute from one address at most (the address is only counted here, for a minute, never written down)
  let hits = new Map(), hitsAt = Date.now();
  function allowed(req) {
    const now = Date.now(); if (now - hitsAt > 60000) { hits = new Map(); hitsAt = now; }
    const who = String(req.headers['fly-client-ip'] || req.socket.remoteAddress || '?');
    const n = (hits.get(who) || 0) + 1; hits.set(who, n);
    return n <= perMinute && hits.size < 20000;
  }
  function take(req, res) {
    let buf = '', big = false;
    req.on('data', (c) => { buf += c; if (buf.length > 2000) { big = true; req.destroy(); } });
    req.on('end', () => {
      if (!big && allowed(req)) {
        try {
          const d = JSON.parse(buf);
          if (d && KINDS.has(d.k)) {
            const line = { e: 'crumb', k: d.k, s: word(d.s, 16), map: word(d.map, 16), online: d.online ? 1 : 0,
              t: Number.isFinite(d.t) ? Math.max(0, Math.min(36000, Math.round(d.t * 10) / 10)) : undefined,
              b: word(d.b, 8), dev: pick(d.dev, ['phone', 'tablet', 'computer']), os: pick(d.os, ['ios', 'android', 'other']),
              app: pick(d.app, ['web', 'inapp', 'cg-app', 'cg-web']), via: pick(d.via, ['game', 'gone']), server: build };
            keep({ at: Date.now(), ...line });
          }
        } catch (e) { /* not ours */ }
      }
      res.writeHead(204, { 'cache-control': 'no-store' }); res.end();
    });
  }
  return {
    // true when the request was ours
    handle(req, res, url) {
      if (url.pathname !== '/crumb') return false;
      if (req.method !== 'POST') { res.writeHead(405); res.end(); } else take(req, res);
      return true;
    },
  };
}
