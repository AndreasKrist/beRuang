import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/*
 * A Convex backend of its own on this computer, with this project's functions and nothing in it, for tests that need
 * the real server. It lives in a temporary folder and is gone afterwards; no account and no other deployment is used.
 */

const WAIT_MS = 100_000;
const BINARIES = process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? homedir(), 'convex', 'binaries') : join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'convex', 'binaries');
const LINKS = ['convex', 'src', 'node_modules'];

/** Why there can't be a backend here, or null when there can. */
export const missingBackend = () => (process.env.BERUANG_LIVE || existsSync(BINARIES) ? null : 'needs the local Convex backend: run it once with BERUANG_LIVE=1 to download it');

export async function startBackend() {
  // Two of them would quietly share one port, and one test would wait for the other for ever.
  if (await fetch('http://127.0.0.1:3210/version').then(() => true, () => false)) throw new Error('A local Convex backend is already running on port 3210. Stop it first.');
  const home = mkdtempSync(join(tmpdir(), 'beruang-live-'));
  for (const name of LINKS) symlinkSync(resolve(name), join(home, name), 'junction');
  writeFileSync(join(home, 'package.json'), JSON.stringify({ name: 'beruang-live-test', private: true, type: 'module', dependencies: { convex: '*' } }));
  // Nothing from the shell may lead it to a real deployment.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VITE_)?CONVEX_/.test(k)));
  const cli = spawn(process.execPath, ['node_modules/convex/bin/main.js', 'dev', '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable'], { cwd: home, env: { ...env, CONVEX_AGENT_MODE: 'anonymous' }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  let said = '';
  const stop = async () => {
    if (cli.exitCode === null) {
      const gone = new Promise((done) => cli.once('exit', done));
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(cli.pid), '/T', '/F']); else process.kill(-cli.pid, 'SIGTERM');
      await gone;
    }
    // The links go first, so that nothing behind them can be touched.
    for (const name of LINKS) { const at = join(home, name); if (process.platform === 'win32') rmdirSync(at); else unlinkSync(at); }
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    await new Promise((ready, fail) => {
      const timer = setTimeout(() => fail(new Error(`The local backend didn’t start.\n${said}`)), WAIT_MS);
      const hear = (text) => { said += text; if (/functions ready/i.test(said)) { clearTimeout(timer); ready(); } };
      cli.stdout.on('data', hear);
      cli.stderr.on('data', hear);
      cli.once('exit', () => { clearTimeout(timer); fail(new Error(`The local backend stopped.\n${said}`)); });
    });
    const url = /^(?:VITE_)?CONVEX_URL=(\S+)/m.exec(readFileSync(join(home, '.env.local'), 'utf8'))?.[1];
    if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error(`Not a local backend: ${url}`);
    const ask = async (kind, path, args) => {
      const r = await (await fetch(`${url}/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, args, format: 'json' }) })).json();
      if (r.status !== 'success') throw new Error(`${path}: ${JSON.stringify(r).slice(0, 400)}`);
      return r.value;
    };
    return { url, stop, home, env: { ...env, CONVEX_AGENT_MODE: 'anonymous' }, query: (path, args) => ask('query', path, args), mutation: (path, args) => ask('mutation', path, args) };
  } catch (e) { await stop(); throw e; }
}
