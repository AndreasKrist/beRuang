import { spawn } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { buildApp } from './a11y/browser.mjs';

/*
 * The tests that need Chrome: `a11y` without an account, `live` with accounts on a backend on this computer. The app is
 * built once for all of them. Words after the command pick files: `node tests/run-browser.mjs focus coedit`.
 */

const only = process.argv.slice(2);
const pick = (folder) => readdirSync(`tests/${folder}`).filter((f) => f.endsWith('.test.mjs')).map((f) => `tests/${folder}/${f}`).filter((f) => !only.length || only.some((o) => f.includes(o)));
const app = await buildApp();
const run = (files, together) => new Promise((done) => {
  if (!files.length) { done(0); return; }
  spawn(process.execPath, ['--test', '--test-force-exit', `--test-concurrency=${together}`, ...files], { stdio: 'inherit', env: { ...process.env, BERUANG_TEST_APP: app } }).on('exit', (code) => done(code ?? 1));
});
// One after the other: only one backend fits on this computer, and with ten more pages open it answers too late.
const codes = [await run(pick('a11y'), 2), await run(pick('live'), 1)];
rmSync(app, { recursive: true, force: true });
process.exit(Math.max(...codes));
