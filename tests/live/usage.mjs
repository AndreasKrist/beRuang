import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Words that look like notes, for accounts as big as real ones. */
export const WORDS = 'coffee morning idea sketch layout client review color paper quiet window river note plan travel recipe garden music light'.split(' ');
export const words = (n, seed) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed * 3) % WORDS.length]).join(' ');

/** Puts rows straight into the tables: saving them one by one would meet the limit of 150 changes a minute. */
export function fill(backend, table, rows) {
  const file = join(backend.home, `${table}.jsonl`);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'import', '--table', table, '--append', '-y', file], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) throw new Error(`import ${table}: ${run.stdout}${run.stderr}`);
}

/** What the backend says about each call it still remembers, by its own count: the numbers Convex bills as Database I/O. */
function callsOf(backend) {
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'logs', '--history', '10000', '--success', '--jsonl'], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 6_000, maxBuffer: 1 << 28 });
  const out = new Map();
  for (const line of (run.stdout ?? '').split('\n')) {
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d.kind !== 'Completion' || !d.usageStats) continue;
    out.set(`${d.executionId ?? d.requestId} ${d.identifier} ${d.timestamp}`, { name: d.identifier.replace('.js', ''), at: d.timestamp, read: d.usageStats.databaseReadBytes ?? 0, write: d.usageStats.databaseWriteBytes ?? 0 });
  }
  return out;
}

/** Asks each time what was used since the last time, in KB, the most expensive first. */
export function meter(backend) {
  /** When the newest call was that is already counted. The backend forgets the oldest ones, so they can't be compared by number. */
  let last = 0;
  let seen = new Set();
  /** The log is read by a program that is stopped after a while. On a busy computer it may not have said anything yet. */
  const fresh = () => {
    for (let i = 0; i < 6; i++) {
      const all = callsOf(backend);
      if (!all.size || (seen.size && ![...all].some(([key, c]) => seen.has(key) || c.at >= last))) continue;
      const found = [...all].filter(([key, c]) => c.at >= last && !seen.has(key));
      seen = new Set(all.keys());
      last = Math.max(last, ...[...all.values()].map((c) => c.at));
      return found.map(([, c]) => c);
    }
    throw new Error('The log of the backend couldn’t be read, so nothing was measured.');
  };
  fresh();
  const spent = () => {
    const sums = {};
    for (const c of fresh()) { const o = (sums[c.name] ??= { calls: 0, read: 0, write: 0 }); o.calls++; o.read += c.read; o.write += c.write; }
    const rows = Object.entries(sums).map(([name, o]) => ({ name, calls: o.calls, read: Math.round(o.read / 1000), write: Math.round(o.write / 1000) })).sort((x, y) => y.read + y.write - x.read - x.write);
    return { total: rows.reduce((s, r) => s + r.read + r.write, 0), rows, calls: (name) => rows.find((r) => r.name === name)?.calls ?? 0 };
  };
  spent.table = (what, s) => console.log(`# ${what}: ${s.total} KB\n${s.rows.slice(0, 12).map((r) => `#   ${r.name.padEnd(30)} ${String(r.calls).padStart(4)} calls ${String(r.read).padStart(6)} KB read ${String(r.write).padStart(6)} KB written`).join('\n')}`);
  return spent;
}

/** All of it added up for each function, as `{ calls, read, write }` in bytes. */
export function usageOf(backend) {
  const out = {};
  for (const c of callsOf(backend).values()) { const u = (out[c.name] ??= { calls: 0, read: 0, write: 0 }); u.calls++; u.read += c.read; u.write += c.write; }
  return out;
}
