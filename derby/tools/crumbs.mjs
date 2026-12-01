#!/usr/bin/env node
// Reads the crash breadcrumbs out of the server's event log and prints the totals: died / start (the crash rate), and
// where the deaths and back-outs happen, split by game build, device and step.
//   node derby/tools/crumbs.mjs [events.jsonl ...]          (default: derby/server/events.jsonl, the local server's)
// On Fly.io the log is on the machine, so run it there (node is installed; the server's files are in /app):
//   fly ssh console -a auto-destruction -C "node /app/derby/tools/crumbs.mjs /data/events.jsonl"
// (the Dockerfile copies this file in) or copy /data/events*.jsonl down with `fly ssh sftp get` and run it here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let files = process.argv.slice(2);
if (!files.length) files = [path.join(here, '../server/events.jsonl')];
const lines = [];
for (const f of files) {
  for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const d = JSON.parse(l); if (d.e === 'crumb') lines.push(d); } catch (e) { /* a torn line */ } }
}
if (!lines.length) { console.log('No crumbs yet in ' + files.join(', ')); process.exit(0); }
const day = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
console.log(`${lines.length} crumbs, ${day(lines[0].at)} to ${day(lines[lines.length - 1].at)} UTC\n`);

function table(title, keyOf) {
  const rows = new Map();
  for (const d of lines) {
    const k = keyOf(d); if (k == null) continue;
    const r = rows.get(k) || { start: 0, ok: 0, left: 0, died: 0, away: 0 }; r[d.k]++; rows.set(k, r);
  }
  console.log(title);
  console.log('  ' + ''.padEnd(28) + 'start'.padStart(7) + 'ok'.padStart(7) + 'left'.padStart(7) + 'died'.padStart(7) + 'away'.padStart(7) + '  died/start');
  for (const [k, r] of [...rows].sort((a, b) => b[1].start - a[1].start)) {
    const rate = r.start ? (100 * r.died / r.start).toFixed(1) + '%' : '-';
    console.log('  ' + String(k).padEnd(28) + [r.start, r.ok, r.left, r.died, r.away].map((n) => String(n).padStart(7)).join('') + '  ' + rate);
  }
  console.log();
}
table('By build', (d) => d.b || '?');
table('By device', (d) => [d.dev, d.os, d.app].join(' '));
table('By map', (d) => d.map + (d.online ? ' online' : ''));

function steps(kind) {
  const by = new Map();
  for (const d of lines) if (d.k === kind) { const k = (d.dev || '?') + ' at ' + (d.s || '?'); const r = by.get(k) || []; r.push(d.t || 0); by.set(k, r); }
  if (!by.size) return;
  console.log(`Where "${kind}" happened (device at step: count, median seconds into the page)`);
  for (const [k, ts] of [...by].sort((a, b) => b[1].length - a[1].length)) { ts.sort((a, b) => a - b); console.log('  ' + k.padEnd(34) + String(ts.length).padStart(5) + '   ' + ts[ts.length >> 1] + ' s'); }
  console.log();
}
steps('died'); steps('away'); steps('left');
