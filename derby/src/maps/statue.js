// The Statue of Liberty at twice Monster Mayhem's size (Will, 2026-11-24: "make the statue of liberty 100% larger"). The
// engine's own stands 176 voxels tall, and its world stops at 256, so at this size she is a drawn model, not voxels:
// she can't be shot down, and nothing drives into her (the island's road runs round her inside its own barriers).
//
// grabStatue(x0, z0, facing)  during the map's build: has the engine's kit build her at (x0, z0), copies the voxels and
//                             takes them out of the world again
// statueMesh(vol, scale)      -> a THREE.Group, its origin at the middle of her lot on the ground
// At twice the size each voxel is cut in eight, and the corners of the figure's rounds are taken off and filled in
// (layer by layer, as the kit draws her), so she is rounder than a blown-up copy would be.
import * as THREE from 'three';
import { idx, voxAt, setVox, ownerAt, bodies, place, ctx, setSeed, LOC, MAT_R, MAT_G, MAT_B, KIND, K } from '../../../src/world.js';
import { liberty, LIBERTY } from '../../../src/nyc_landmarks.js';

export function grabStatue(x0, z0, facing = 0) {
  const S = LIBERTY.S, NY = LIBERTY.TOP + 4, m = new Uint8Array(S * NY * S);
  setSeed(1886); ctx.lot = -1; ctx.L = 1;
  place(x0, z0, facing, S); liberty(LOC, LOC, 1); place(0, 0, -1); ctx.L = 3;
  for (let y = 0; y < NY; y++) for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const i = idx(x0 + x, y, z0 + z), v = voxAt(i);
    if (v) { m[(y * S + z) * S + x] = v; setVox(i, 0); }
  }
  return { S, NY, m, ped: LIBERTY.PED };
}

// Any of the engine's buildings, taken the same way to be drawn bigger than it is built (maps/capital.js): `make` builds it
// on a lot S across at (x0, z0), which must be bare, turned to `facing`; the voxels up to NY are copied and taken out.
// Its mesh rounds every corner (ped 0), as the statue's figure is.
export function grabModel(make, S, NY, x0, z0, facing = 0, L = 2, o = {}, seed = 1791) {
  const m = new Uint8Array(S * NY * S);
  setSeed(seed); ctx.lot = -1; ctx.L = L;
  place(x0, z0, facing, S); make(LOC, LOC, L, o); place(0, 0, -1); ctx.L = 3;
  // (its trees are left out of the copy: drawn bigger they would be trees in great cubes. `trees` says where each
  // stood, [x, z, cherry] from the lot's corner, for the map to stand one of its own there, maps/trees.js)
  const foot = new Map();
  for (let y = 0; y < NY; y++) for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const i = idx(x0 + x, y, z0 + z), v = voxAt(i);
    if (!v) continue;
    const id = ownerAt(i), B = bodies[id];
    if (B && B.kind === 'tree') { if (y === 2) { const f = foot.get(id) || [0, 0, 0, /cherry/i.test(B.name) ? 1 : 0]; f[0] += x + 0.5; f[1] += z + 0.5; f[2]++; foot.set(id, f); } }
    else m[(y * S + z) * S + x] = v;
    setVox(i, 0);
  }
  return { S, NY, m, ped: 0, trees: [...foot.values()].map(([x, z, n, c]) => [x / n, z / n, c]) };
}

// each small cube a shade of its own, as the world's voxels are (greedy models). A function of its own, out here: a hook made
// inside statueMesh would keep that call's whole scope alive as long as the model (its cube grids, its face lists), which
// on Midnight Tokyo's thirteen models was about 30 MB of lists and more in grids
function cellShade(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCell;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCell = position - normal * 0.5;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCell;')
    .replace('#include <color_fragment>', '#include <color_fragment>\n{ vec3 c = floor(vCell + 0.001); float h = fract(sin(dot(mod(c, 97.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453); diffuseColor.rgb *= 0.9 + 0.16 * h; }');
}

export function statueMesh(vol, scale = 2, { glow = [3.2, 2.5, 0.9], greedy = false } = {}) {
  const { S, NY, m, ped } = vol, F = 2, FS = S * F, FY = NY * F, f = new Uint8Array(FS * FY * FS);
  const at = (x, y, z) => (x < 0 || z < 0 || y < 0 || x >= S || z >= S || y >= NY ? 0 : m[(y * S + z) * S + x]);
  // the air outside her, found from the edge of the box: faces are drawn only against it (the pedestal is hollow)
  const out = new Uint8Array(S * NY * S), q = new Int32Array(S * NY * S); let qh = 0, qn = 0;
  const push = (x, y, z) => { if (x < 0 || z < 0 || y < 0 || x >= S || z >= S || y >= NY) return; const c = (y * S + z) * S + x; if (m[c] || out[c]) return; out[c] = 1; q[qn++] = c; };
  for (let y = 0; y < NY; y++) for (let a = 0; a < S; a++) { push(a, y, 0); push(a, y, S - 1); push(0, y, a); push(S - 1, y, a); }
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) push(x, NY - 1, z);
  while (qh < qn) { const c = q[qh++], x = c % S, z = ((c / S) | 0) % S, y = (c / (S * S)) | 0; push(x + 1, y, z); push(x - 1, y, z); push(x, y + 1, z); push(x, y - 1, z); push(x, y, z + 1); push(x, y, z - 1); }
  let bx0 = S, bx1 = -1, by0 = NY, by1 = -1, bz0 = S, bz1 = -1;
  // each voxel in eight; on the figure (over the pedestal) a corner that sticks out is taken off, one that is tucked in filled
  for (let y = 0; y < NY; y++) for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const v = m[(y * S + z) * S + x], round = y >= ped;
    for (let c = 0; c < 2; c++) for (let a = 0; a < 2; a++) {
      let w = v;
      if (round) {
        const dx = a ? 1 : -1, dz = c ? 1 : -1, nx = at(x + dx, y, z), nz = at(x, y, z + dz);
        if (v) { if (!nx && !nz && !at(x + dx, y, z + dz) && at(x - dx, y, z) && at(x, y, z - dz)) w = 0; } else if (nx && nz) w = nx;
      }
      if (!w) continue;
      for (let b = 0; b < 2; b++) f[((y * 2 + b) * FS + z * 2 + c) * FS + x * 2 + a] = w;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; if (z < bz0) bz0 = z; if (z > bz1) bz1 = z;
    }
  }
  // the box round what is there, in small cubes: the faces are looked for only inside it (most of a lot is air: a building
  // with a lawn round it, a tower that thins out, a wall a few cubes high on a big lot spent most of the build on air)
  const X0 = bx0 * 2, X1 = bx1 * 2 + 2, Y0 = by0 * 2, Y1 = by1 * 2 + 2, Z0 = bz0 * 2, Z1 = bz1 * 2 + 2;
  const open = (x, y, z) => {   // is this small cube air that can be seen from outside?
    if (x < 0 || z < 0 || y < 0 || x >= FS || z >= FS || y >= FY) return y >= 0;
    if (f[(y * FS + z) * FS + x]) return false;
    const c = ((y >> 1) * S + (z >> 1)) * S + (x >> 1); return !!(out[c] || m[c]);
  };
  // the faces, a side at a time, runs of one material in a row drawn as one
  const pos = [], col = [], nor = [], ind = [], gpos = [], gind = [];
  const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const quad = (P, I, c) => { const b = P.length / 3; P.push(...c); I.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  const H0 = FS / 2;
  // The faces are found from the small cubes that are there, not by sweeping the whole box: a lot is mostly air, and the
  // sweep (six sides, every slice, every cell) was most of a city race's build (Midnight Tokyo's landmarks 3.7 s of 9 on a
  // desktop, 2026-12-02). The cubes are listed in (y, z, x) order, which is the order the sweep met them in within each
  // slice (greedy) or row (runs), so the faces, and so the mesh, come out exactly as before.
  const cells = [];
  for (let y = Y0; y < Y1; y++) for (let z = Z0; z < Z1; z++) { const r = (y * FS + z) * FS; for (let x = X0; x < X1; x++) if (f[r + x]) cells.push(r + x); }
  const FS2 = FS * FS;
  for (const [sx, sy, sz] of SIDES) {
    // this side's faces, grouped by slice (greedy) or by row (runs), as [where, material] pairs
    const groups = [];
    for (let n = 0; n < cells.length; n++) {
      const i = cells[n], x = i % FS, z = ((i / FS) | 0) % FS, y = (i / FS2) | 0;
      if (!open(x + sx, y + sy, z + sz)) continue;
      let key, at;
      if (greedy) { key = sx ? x : sy ? y : z; at = (sy ? z : y) * FS + (sx ? z : x); }   // slice b; v * NU + u (NU = FS)
      else { key = y * FS + (sx ? x : z); at = sx ? z : x; }   // row (y, b); a along it
      (groups[key] || (groups[key] = [])).push(at, f[i]);
    }
    if (greedy) {
      // (a building's flat walls, drawn in the biggest rectangles of one material that cover them, a slice at a time; the
      // grain a voxel has is then put back by the material, below)
      const NU = FS, NV = sy ? FS : FY, mask = new Uint8Array(NU * NV);
      for (let b = 0; b < groups.length; b++) {
        const G = groups[b]; if (!G) continue;
        for (let k = 0; k < G.length; k += 2) mask[G[k]] = G[k + 1];
        for (let k = 0; k < G.length; k += 2) {
          const p = G[k], mat = mask[p]; if (!mat) continue;
          const u = p % NU, v = (p / NU) | 0;
          let w = 1; while (u + w < NU && mask[v * NU + u + w] === mat) w++;
          let h = 1; grow: for (; v + h < NV; h++) for (let k2 = 0; k2 < w; k2++) if (mask[(v + h) * NU + u + k2] !== mat) break grow;
          for (let j = 0; j < h; j++) mask.fill(0, (v + j) * NU + u, (v + j) * NU + u + w);
          const a0 = u, a1 = u + w, v0 = v, v1 = v + h, B = b + (sx + sy + sz > 0 ? 1 : 0);
          let c;
          if (sx) c = sx < 0 ? [B, v0, a1, B, v1, a1, B, v1, a0, B, v0, a0] : [B, v0, a0, B, v1, a0, B, v1, a1, B, v0, a1];
          else if (sz) c = sz < 0 ? [a0, v0, B, a0, v1, B, a1, v1, B, a1, v0, B] : [a1, v0, B, a1, v1, B, a0, v1, B, a0, v0, B];
          else c = sy > 0 ? [a0, B, v0, a0, B, v1, a1, B, v1, a1, B, v0] : [a0, B, v0, a1, B, v0, a1, B, v1, a0, B, v1];
          for (let q = 0; q < 12; q += 3) { c[q] -= H0; c[q + 2] -= H0; }
          if (KIND[mat] === K.LIT) quad(gpos, gind, c);
          else { quad(pos, ind, c); for (let q = 0; q < 4; q++) { col.push(MAT_R[mat], MAT_G[mat], MAT_B[mat]); nor.push(sx, sy, sz); } }
        }
      }
      continue;
    }
    // runs of one material in a row drawn as one (along z for the east and west faces, along x for the rest)
    const along = sx ? 2 : 0;
    const emit = (y, b, a0, a1, mat) => {
      const lit = KIND[mat] === K.LIT;
      const u0 = along === 2 ? [b, a0] : [a0, b];   // (x, z) of the run's start, at the cube's low corner
      let c;
      if (sx) { const X = b + (sx > 0 ? 1 : 0); c = sx < 0 ? [X, y, a1, X, y + 1, a1, X, y + 1, a0, X, y, a0] : [X, y, a0, X, y + 1, a0, X, y + 1, a1, X, y, a1]; }
      else if (sz) { const Z = b + (sz > 0 ? 1 : 0); c = sz < 0 ? [a0, y, Z, a0, y + 1, Z, a1, y + 1, Z, a1, y, Z] : [a1, y, Z, a1, y + 1, Z, a0, y + 1, Z, a0, y, Z]; }
      else { const Y = y + (sy > 0 ? 1 : 0); c = sy > 0 ? [a0, Y, b, a0, Y, b + 1, a1, Y, b + 1, a1, Y, b] : [a0, Y, b, a1, Y, b, a1, Y, b + 1, a0, Y, b + 1]; }
      for (let q = 0; q < 12; q += 3) { c[q] -= H0; c[q + 2] -= H0; }
      if (lit) quad(gpos, gind, c);
      else {
        quad(pos, ind, c);
        const h = Math.sin(u0[0] * 12.9898 + y * 78.233 + u0[1] * 37.719) * 43758.5453, t = 0.94 + 0.1 * (h - Math.floor(h));
        for (let q = 0; q < 4; q++) { col.push(MAT_R[mat] * t, MAT_G[mat] * t, MAT_B[mat] * t); nor.push(sx, sy, sz); }
      }
    };
    for (let key = 0; key < groups.length; key++) {
      const G = groups[key]; if (!G) continue;
      const y = (key / FS) | 0, b = key % FS;
      let start = G[0], mat = G[1], end = start + 1;
      for (let k = 2; k < G.length; k += 2) {
        if (G[k] === end && G[k + 1] === mat) { end++; continue; }
        emit(y, b, start, end, mat); start = G[k]; mat = G[k + 1]; end = start + 1;
      }
      emit(y, b, start, end, mat);
    }
  }
  const grp = new THREE.Group(), k = scale / F;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(ind);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (greedy) mat.onBeforeCompile = cellShade;
  const body = new THREE.Mesh(g, mat); body.castShadow = false; body.receiveShadow = false; grp.add(body);
  if (gind.length) {
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gpos, 3)); gg.setIndex(gind);
    grp.add(new THREE.Mesh(gg, new THREE.MeshBasicMaterial({ color: new THREE.Color(...glow), toneMapped: false })));
  }
  grp.scale.setScalar(k); grp.userData.tris = (ind.length + gind.length) / 3; grp.userData.top = FY * k;
  return grp;
}
