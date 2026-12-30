import { spawnSync } from 'node:child_process';

/** What each function read and wrote so far, by the backend's own count: the numbers Convex bills as Database I/O. */
export function usageOf(backend) {
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'logs', '--history', '1000', '--success', '--jsonl'], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 6_000, maxBuffer: 1 << 28 });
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
  let last = usageOf(backend);
  const spent = () => {
    const now = usageOf(backend);
    const rows = Object.entries(now).map(([name, u]) => { const o = last[name] ?? { calls: 0, read: 0, write: 0 }; return { name, calls: u.calls - o.calls, read: Math.round((u.read - o.read) / 1000), write: Math.round((u.write - o.write) / 1000) }; }).filter((r) => r.calls > 0).sort((a, b) => b.read + b.write - a.read - a.write);
    last = now;
    return { total: rows.reduce((s, r) => s + r.read + r.write, 0), rows };
  };
  spent.table = (what, s) => console.log(`# ${what}: ${s.total} KB\n${s.rows.slice(0, 12).map((r) => `#   ${r.name.padEnd(30)} ${String(r.calls).padStart(4)} calls ${String(r.read).padStart(6)} KB read ${String(r.write).padStart(6)} KB written`).join('\n')}`);
  return spent;
}
