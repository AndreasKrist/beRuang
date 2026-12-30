import { spawnSync } from 'node:child_process';
import { serve } from './a11y/browser.mjs';
import { startBackend } from './live/backend.mjs';

/*
 * beRuang to try out by hand, with a backend that only exists on this computer: `node tests/play.mjs`. Nothing reaches
 * the cloud, everyone may connect Claude, and everything is gone after Ctrl+C.
 */

console.log('Starting. This takes about half a minute.');
const backend = await startBackend();
const app = await serve(backend.url);
const convex = (...args) => {
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', ...args], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) throw new Error(run.stdout + run.stderr);
};
let leaving = false;
const leave = async () => {
  if (leaving) return;
  leaving = true;
  console.log('Stopping.');
  await app.close();
  await backend.stop();
  process.exit(0);
};
process.on('SIGINT', () => void leave());
process.on('SIGTERM', () => void leave());
try {
  convex('env', 'set', 'APP_URL', app.url);
  convex('run', 'mcpAuth:allow', '{"on":true}');
} catch (err) {
  console.error(err.message);
  await leave();
}
const mcp = backend.url.replace(/\d+$/, (port) => String(Number(port) + 1));
console.log(`\nbeRuang:   ${app.url}  (sign up with any email, like me@example.test)\nConnector: ${mcp}/mcp\n\nClaude Code: claude mcp add --transport http beruang-lokal ${mcp}/mcp\nthen /mcp in Claude Code to sign in. Ctrl+C here stops everything.\n`);
if (process.argv.includes('--check')) {
  const [page, server] = await Promise.all([fetch(app.url), fetch(`${mcp}/mcp`, { method: 'POST', body: '{}' })]);
  const made = await backend.mutation('auth:registerWithEmail', { name: 'Me', email: 'me@example.test', password: `made-up-${crypto.randomUUID()}` });
  const may = made.sessionToken && await backend.query('mcpAuth:status', { sessionToken: made.sessionToken });
  console.log('check', page.status, server.status, may?.available, may?.url);
  await leave();
}
