// The game on CrazyGames (the CrazyGames build only: node derby/build-crazygames.mjs; everywhere else CG is false and
// nothing here does anything). Their SDK lives in the host page the build writes (index.html), which shows the game
// (game.html) in a frame and hands it the SDK's handle as window.mmCG, as Monster Mayhem's does (src/cg.js reads it).
// The game page loads itself again for each map, inside that frame, so the SDK is started once and stays put.
// What CrazyGames asks of a game (docs.crazygames.com/requirements, read 2026-12-03), and where it is done:
//   gameplayStart / gameplayStop     a round being played, or not (menus, results, garage, pause, an ad): main.js frame
//   loadingStart / loadingStop       the map being built: main.js at the top and once built; leave.js on the way out
//   their muteAudio setting first    main.js hush()
//   video ads only through the SDK, never during play or on a menu button: a midgame ad as a round ends, with the game
//                                    and its sound stopped until it is over (midgame here, main.js over)
//   their device type, not touch detection, for touch controls: main.js TOUCH
//   no fullscreen of our own (theirs is on the page), no page scroll from the wheel or the arrows: main.js
//   their username in online play: net.js; online rounds go to our Fly server (build.mjs AD_SERVER)
//   no reports or breadcrumbs sent (their file server has no /report): report.js, page.html
//   happytime on a win: main.js over
import * as cg from '../../src/cg.js';

export const CG = typeof __CG__ !== 'undefined' && __CG__;   // (build.mjs define)
export { cg };
// the SDK is up (on their site, or their local test mode on localhost)
export const cgOn = () => CG && cg.onCG();

// a midgame video ad: pause() when it starts (stop the game and its sound), resume() when it is over, played or not.
// The SDK shows at most one every 3 minutes and quietly skips the rest, so this can be asked at the end of every round.
export function midgame({ pause, resume }) {
  const C = cgOn() ? window.mmCG : null;
  if (!C || !C.ad) return false;
  let on = false;
  C.ad('midgame', { started() { on = true; pause(); }, done() { if (on) { on = false; resume(); } } });
  return true;
}
