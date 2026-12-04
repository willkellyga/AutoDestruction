// A page short of memory: a phone or tablet playing inside another site's page (CrazyGames, in their app or their mobile
// site). In CrazyGames' iPhone app their page, its ads and the game share one web page process with one limit, 2,048 MB,
// and about 1,750 MB of it is in use before the game starts building (Monster Destruction.io's crash logs, 2026-11-29),
// so the game has about 300 MB. (Measured on Will's iPhone, 2026-12-04: the app's own page holds about 200 to 270 MB of
// that limit, so a game has about 1.7 GB there. These savings stay, for older phones with lower limits.) On such a page
// the game saves what it can:
//   - the sounds decode at 24,000 samples a second instead of the device's 48,000 (half the memory; the clips lose
//     what is above 12 kHz, which a phone's speaker barely plays)
//   - the engine's low-memory settings (src/cg.js lowMem): the ground's texture inside 2048, and no meshing worker during
//     the build; main.js then leaves it off altogether (its copy of the world), so changed chunks are meshed on the page
//   - the far city starts as its cheap far copy and is built in full as the car comes near (src/sim.js farSkip)
// ?lowmem=1 or ?lowmem=0 forces it either way (for tests, or a phone on our own site).
// Imported first of all (by flags.js), because src/ground.js reads the engine's switch as it loads.
const q = /[?&]lowmem=([01])/.exec(location.search);
const touch = (() => { try { return navigator.maxTouchPoints > 0 && !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { return false; } })();
const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();   // (a page from another site can't even ask)
export const LOW_MEM = q ? q[1] === '1' : touch && framed;
if (LOW_MEM) {
  // the engine's switch (src/cg.js lowMem) reads the CrazyGames SDK's handle: a stand-in that does nothing else
  if (!window.mmCG) window.mmCG = { on: true, stub: true, gameplay() {}, loading() {}, happy() {}, muted: () => false, onSettings() {}, device: null, user: null };
  // every AudioContext made from here on runs at 24 kHz (decoded sound is stored at the context's rate)
  const A = window.AudioContext || window.webkitAudioContext;
  if (A) {
    const Low = function (opts) { try { return new A({ ...(opts || {}), sampleRate: 24000 }); } catch (e) { return new A(opts); } };   // (an old browser without the option: as before)
    Low.prototype = A.prototype;
    if (window.AudioContext) window.AudioContext = Low;
    if (window.webkitAudioContext) window.webkitAudioContext = Low;
  }
}
