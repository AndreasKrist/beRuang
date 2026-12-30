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

/** What each function read and wrote so far, by the backend's own count: the numbers Convex bills as Database I/O. */
export function usageOf(backend) {
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'logs', '--history', '10000', '--success', '--jsonl'], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 6_000, maxBuffer: 1 << 28 });
  const out = {};
  for (const line of (run.stdout ?? '').split('\n')) {
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d.kind !== 'Completion' || !d.usageStats) continue;
    const u = (out[d.identifier.replace('.js', '')] ??= { calls: 0, read: 0, write: 0 });
    u.calls++; u.read += d.usageStats.databaseReadBytes ?? 0; u.write += d.usageStats.databaseWriteBytes ?? 0;
  }
  return out;
}

/** Asks each time what was used since the last time, in KB, the most expensive first. */
export function meter(backend) {
  /** The log is read by a program that is stopped after a while. On a busy computer it may not have said anything yet. */
  const read = (before) => {
    for (let i = 0; i < 6; i++) {
      const now = usageOf(backend);
      if (Object.keys(now).length && Object.entries(before).every(([name, u]) => (now[name]?.calls ?? 0) >= u.calls)) return now;
    }
    throw new Error('The log of the backend couldn’t be read, so nothing was measured.');
  };
  let last = read({});
  const spent = () => {
    const now = read(last);
    const rows = Object.entries(now).map(([name, u]) => { const o = last[name] ?? { calls: 0, read: 0, write: 0 }; return { name, calls: u.calls - o.calls, read: Math.round((u.read - o.read) / 1000), write: Math.round((u.write - o.write) / 1000) }; }).filter((r) => r.calls > 0).sort((a, b) => b.read + b.write - a.read - a.write);
    last = now;
    return { total: rows.reduce((s, r) => s + r.read + r.write, 0), rows, calls: (name) => rows.find((r) => r.name === name)?.calls ?? 0 };
  };
  spent.table = (what, s) => console.log(`# ${what}: ${s.total} KB\n${s.rows.slice(0, 12).map((r) => `#   ${r.name.padEnd(30)} ${String(r.calls).padStart(4)} calls ${String(r.read).padStart(6)} KB read ${String(r.write).padStart(6)} KB written`).join('\n')}`);
  return spent;
}
