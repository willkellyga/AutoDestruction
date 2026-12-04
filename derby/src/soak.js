// Hands-free play, for testing on real phones, tablets and browsers (?soak=1, or ?soak=<rounds>): the page starts the
// round by itself, the game's own AI drives the player's car (as in derby/tools/playtest.cjs), and a few seconds after
// the results it loads the next map, round the seven on the start card, so a device can be left to play while its
// reports (report.js: frame rate, slowest frame, memory, errors) come in on the server's /host page. ?perf=1 shows them
// on the screen too. Nothing here runs without ?soak= in the address.
const ROTA = ['arena', 'base', 'empire', 'fair', 'steel', 'capital', 'tokyo'];
const N = 'ad-soak-n';

export function soakRounds() { const m = /[?&]soak=(\d+)/.exec(location.search); return m ? +m[1] || 1e9 : 0; }
// ?soakmax=<seconds>: a round played longer than that goes on to the next map (a survival round the AI never loses)
const soakMax = () => { const m = /[?&]soakmax=(\d+)/.exec(location.search); return m ? +m[1] : 0; };

export function startSoak({ game, mode, player, MAP, chooseMap, pauseOff, brief }) {
  const want = soakRounds(); if (!want) return;
  const get = () => { try { return +sessionStorage.getItem(N) || 0; } catch (e) { return 0; } };
  const put = (v) => { try { sessionStorage.setItem(N, String(v)); } catch (e) { /* this page only */ } };
  let overAt = 0, started = false, leaving = false, playAt = 0; const max = soakMax();
  const click = (id) => { const el = document.getElementById(id); if (el && !el.hidden) { el.click(); return true; } return false; };
  setInterval(() => {
    if (leaving) return;
    const p = player();
    if (game.paused) pauseOff();
    // the start: a first visit's card, or the mode's card; the home screen goes straight to the next map
    if (game.state === 'menu' && !started) { started = click('first') || click('go'); return; }
    if (game.home && !started) { next(); return; }
    if ((game.state === 'play' || game.state === 'dead') && p && !p.dead && !p.driver) { if (mode.pilot) mode.pilot(true); else if (mode.adopt) mode.adopt(p); }
    if (game.state === 'dead') click('dead-go');
    if (game.state === 'play' && !playAt) playAt = performance.now();
    if (max && playAt && game.state !== 'over' && performance.now() - playAt > max * 1000) { next(); return; }
    if (game.state === 'over') { if (!overAt) overAt = performance.now(); else if (performance.now() - overAt > 6000) next(); }
  }, 500);
  function next() {
    const n = get() + 1; put(n);
    if (n >= want) { leaving = true; return; }
    const id = ROTA[(ROTA.indexOf(MAP.id) + 1) % ROTA.length];
    leaving = true; brief(); chooseMap(id);
  }
}
