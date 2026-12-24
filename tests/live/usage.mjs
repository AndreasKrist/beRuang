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
