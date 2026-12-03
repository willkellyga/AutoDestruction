#!/usr/bin/env node
// The balance sheet: every part's numbers, and a check of the balance rules (December 2026 balance pass).
//   node derby/tools/balance.mjs          prints the sheet, exits 1 if a rule is broken (npm test runs it)
//   node derby/tools/balance.mjs --quiet  only the rule check
// The rules:
//   1. Pricier is better in its slot: a paid weapon beats every cheaper one in its slot on damage a second, on its
//      biggest volley, or on reach, or it does something they can't (homing, aims itself, over walls, mines, burns,
//      cuts). A dearer body is never beaten on everything by a cheaper one (6).
//   2. Power keeps it fair: a dearer gun in a slot uses at least the Power of a cheaper one (the odd ones out, a
//      flamer, saws or mines, are priced on their own).
//   3. No one-hit wrecks: no volley or crash takes more than about 45% of a starter car's health.
//   4. Bonuses stop stacking: ram and top speed stay under their caps (parts.js CAP) over every build.
//   5. Armour costs every body the same share of its speed.
// Damage a second counts a rocket's or shell's blast at 0.6 on the car it hits (the blast falls off from the car's
// middle); the biggest volley counts it at 0.8, about the most a clean hit took in headless test drives (Dec 2026).
import { PARTS, STARTER, CAP, statsOf } from '../src/parts.js';
import { CRASH } from '../src/tuning.js';

const quiet = process.argv.includes('--quiet');
const SPLASH_ON_HIT = 0.6, SPLASH_WORST = 0.8, STARTER_HP = PARTS.body[STARTER.body].hp, ONE_HIT = 0.47 * STARTER_HP;
const GUNS = ['primary', 'roof', 'door', 'secondary'];
const n = (slot) => (slot === 'door' ? 2 : 1);
// damage a second (perfect aim, both doors), the biggest volley, and what else it does
function sheet(slot, p) {
  if (p.blade) return { dps: p.blade, burst: 0, edge: 'cuts' };
  if (!p.dmg) return null;
  const hit = (k) => (p.mine ? p.splash : (p.pellets || 1) * p.dmg * (p.mortar ? 0.6 : 1) + (p.splash || 0) * k);
  const per = hit(SPLASH_ON_HIT);   // (a mine is all blast; a mortar shell lands 0.6 of its hit on top of a car, specials.js)
  const burst = (p.rate ? p.dmg : (p.salvo || 1) * hit(SPLASH_WORST)) * n(slot);
  const dps = (p.rate ? p.rate * p.dmg : (p.salvo || 1) * per / p.reload) * n(slot) + (p.burn || 0);
  const edge = p.seek ? 'homing' : p.arc ? 'aims itself' : p.mortar ? 'over walls' : p.mine ? 'mines' : p.burn ? 'burns' : '';
  return { dps, burst, edge, range: p.range || 0 };
}
const fails = [];
const fail = (s) => fails.push(s);
const pad = (v, w) => String(v).padEnd(w);

for (const slot of GUNS) {
  const rows = Object.entries(PARTS[slot]).map(([k, p]) => ({ k, p, s: sheet(slot, p) })).filter((r) => r.s).sort((a, b) => a.p.cost - b.p.cost);
  if (!quiet) {
    console.log(`\n${slot}`);
    for (const { k, p, s } of rows) console.log('  ' + pad(k, 10) + pad(p.cost, 6) + pad(`${p.power} Pw`, 7) + pad(`${s.dps.toFixed(1)}/s`, 9) + pad(`volley ${s.burst.toFixed(0)}`, 11) + pad(s.range ? `reach ${s.range}` : '', 11) + s.edge);
  }
  for (const a of rows) {
    if (a.s.burst > ONE_HIT) fail(`${slot} ${a.k}: a volley of ${a.s.burst.toFixed(0)} is over ${ONE_HIT.toFixed(0)} (rule 3)`);
    for (const b of rows) {
      if (b.p.cost >= a.p.cost) continue;   // b is cheaper
      if (!a.s.edge && !b.s.edge && a.p.power < b.p.power) fail(`${slot} ${a.k} (${a.p.cost}) uses less Power than the cheaper ${b.k} (rule 2)`);
      if (!a.s.edge && a.s.dps <= b.s.dps && a.s.burst <= b.s.burst && a.s.range <= b.s.range) fail(`${slot} ${a.k} (${a.p.cost}) is no better than the cheaper ${b.k} at anything (rule 1)`);
    }
  }
}

// rule 3 for crashes, and rule 4 over every build of the parts that stack
const keys = (slot) => Object.keys(PARTS[slot]);
let ram = 0, ramAt = '', topK = 0, topAt = '';
for (const body of keys('body')) for (const front of keys('front')) for (const wheels of keys('wheels')) for (const engine of keys('engine')) for (const armour of keys('armour')) {
  const s = statsOf({ ...STARTER, body, front, wheels, engine, armour, primary: 'mg', secondary: 'none' });
  if (s.ram > ram) { ram = s.ram; ramAt = `${body} ${front} ${wheels} ${engine} ${armour}`; }
  const k = s.top / PARTS.body[body].top; if (k > topK) { topK = k; topAt = `${body} ${wheels} ${engine}`; }
}
if (!quiet) console.log(`\nstacking\n  most ram   ${ram.toFixed(2)}x (${ramAt}), cap ${CAP.ram}x\n  most speed ${topK.toFixed(2)}x the body's (${topAt}), cap ${CAP.topK}x\n  one crash  at most ${CRASH.maxHit} (a starter car has ${STARTER_HP})`);
if (ram > CAP.ram + 1e-9) fail(`ram reaches ${ram.toFixed(2)}x (rule 4)`);
if (topK > CAP.topK + 1e-9) fail(`top speed reaches ${topK.toFixed(2)}x (rule 4)`);
if (!(CRASH.maxHit <= ONE_HIT)) fail(`one crash can take ${CRASH.maxHit} (rule 3)`);

// rule 5: what the heaviest armour costs each body in top speed
const cost = keys('body').map((body) => [body, 1 - statsOf({ ...STARTER, body, armour: 'heavy' }).top / statsOf({ ...STARTER, body, armour: 'none' }).top]);
const lo = Math.min(...cost.map((c) => c[1])), hi = Math.max(...cost.map((c) => c[1]));
if (!quiet) console.log(`\narmour\n  the battle cage costs ${(lo * 100).toFixed(1)}% to ${(hi * 100).toFixed(1)}% of top speed`);
if (hi - lo > 0.025) fail(`the battle cage costs one body ${(lo * 100).toFixed(1)}% of its speed and another ${(hi * 100).toFixed(1)}% (rule 5)`);

// rule 6: a body that a cheaper (or same-priced) one beats on everything
const B = PARTS.body, STATS = ['hp', 'power', 'top', 'accel', 'turn', 'grip', 'ram'];
if (!quiet) { console.log('\nbodies'); for (const [k, b] of Object.entries(B).sort((x, y) => x[1].cost - y[1].cost)) console.log('  ' + pad(k, 10) + pad(b.cost, 6) + STATS.map((s) => pad(`${s} ${b[s]}`, 11)).join('')); }
for (const [a, A] of Object.entries(B)) for (const [b, Bb] of Object.entries(B)) {
  if (a === b || Bb.cost > A.cost) continue;
  if (STATS.every((s) => Bb[s] >= A[s])) fail(`body ${a} (${A.cost}) is beaten on everything by ${b} (${Bb.cost}) (rule 6)`);
}

if (fails.length) { console.log('\nBalance rules broken:'); for (const f of fails) console.log('  FAIL  ' + f); process.exit(1); }
console.log(quiet ? 'balance rules: all ok' : '\nbalance rules: all ok');
