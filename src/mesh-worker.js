// Builds chunk meshes off the page's thread (bundled on its own by build.py, with the same map settings as the game, and
// carried in the game as text; started by sim.js). It keeps its own copy of the voxel world: the whole store once the world
// is built, then each request brings the cells the game wrote since the last one (world.js wlog), so a mesh is built from
// the world as it was when it was asked for, or a little later (below). A changed chunk is asked for again by the game.
// Messages in: { store } once; then { w: written cells, jobs: [[0, chunk, cx, cz] or [1, region, cx0, cz0, R, s], ...] }
// (kind 2 is a chunk asked for by sim.js meshWorkerCheck).
// Messages out: one per job, { t, k, p: packed mesh or null, ms }, its arrays handed over; or { error } when it cannot go on.
import { storeLoad, putCells } from './world.js';
import { chunkPack, regionPack, freeArray } from './mesh.js';

// Jobs wait in two queues and are done one at a time, a nearby chunk before any far region (2026-11-25): a message's
// jobs used to be done in one go, so the game kept only two far regions out at a time lest a bite wait behind them, and
// the far city lagged behind falling buildings. Between jobs the worker takes new messages, so a chunk asked for now
// waits for one region at most. A job may be built from a world a little newer than when it was asked for (the cells
// written since come with each message); a chunk changed since is asked for again anyway.
let ok = false, busy = false;
const chunks = [], regions = [], tick = new MessageChannel();
function next() {
  const j = chunks.length ? chunks.shift() : regions.shift();
  if (!j) { busy = false; return; }
  try {
    const t0 = performance.now(), p = j[0] === 1 ? regionPack(j[2], j[3], j[4], j[5]) : chunkPack(j[2], j[3]);
    self.postMessage({ t: j[0], k: j[1], p, ms: performance.now() - t0 }, p ? [p.pa.buffer, p.pc.buffer, p.ix.buffer] : []);
  } catch (err) { ok = false; busy = false; chunks.length = 0; regions.length = 0; self.postMessage({ error: String(err && err.stack || err) }); return; }
  tick.port2.postMessage(0);
}
tick.port1.onmessage = next;
self.onmessage = (e) => {
  const d = e.data;
  try {
    if (d.store) { storeLoad(d.store); freeArray(d.store.tab); freeArray(d.store.ftab); ok = true; return; }   // (both copied in; the pools are kept)
    if (!ok) return;
    if (d.w && d.w.length) putCells(d.w);
    if (d.w) freeArray(d.w);   // handed back now, not left for this worker's garbage collector (memory, Safari, 2026-11-30)
    for (const j of d.jobs) (j[0] === 1 ? regions : chunks).push(j);
    if (!busy && (chunks.length || regions.length)) { busy = true; tick.port2.postMessage(0); }
  } catch (err) { ok = false; self.postMessage({ error: String(err && err.stack || err) }); }
};
