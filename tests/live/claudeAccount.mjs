import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const CALLBACK = 'http://localhost/callback'; const VERIFIER = 'made-up-verifier-that-is-long-enough-for-the-rules-000';

/** A new account that let Claude in, without the page for that: `claude.test.mjs` looks at that one. `tool` is what Claude does then. */
export async function claudeAccount(backend, spaces) {
  const site = backend.url.replace(/\d+$/, (port) => String(Number(port) + 1));
  const run = spawnSync(process.execPath, ['node_modules/convex/bin/main.js', 'run', 'mcpAuth:allow', '{"on":true}'], { cwd: backend.home, env: backend.env, encoding: 'utf8', timeout: 60_000 });
  if (run.status !== 0) throw new Error(run.stdout + run.stderr);
  const { sessionToken: token } = await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: 'ana@example.test', password: `made-up-${crypto.randomUUID()}` });
  for (const [id, name] of Object.entries(spaces)) await backend.mutation('workspace:upsertSpace', { sessionToken: token, id, name, accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
  await backend.mutation('auth:completeOnboarding', { sessionToken: token });

  const { client_id: clientId } = await (await fetch(`${site}/register`, { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK] }) })).json();
  const sent = await fetch(`${site}/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256' })}`, { redirect: 'manual' });
  const { redirect } = await backend.mutation('oauth:answerRequest', { sessionToken: token, request: new URL(sent.headers.get('location')).searchParams.get('request'), allow: true });
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code: new URL(redirect).searchParams.get('code'), redirect_uri: CALLBACK, code_verifier: VERIFIER });
  const { access_token: access } = await (await fetch(`${site}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })).json();

  const tool = async (name, args = {}) => {
    const res = await fetch(`${site}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
    const { result } = await res.json();
    assert.ok(result && !result.isError, `${name}: ${JSON.stringify(result)}`);
    return result.structuredContent;
  };
  return { token, tool };
}

export const shot = async (what, name) => { if (process.env.SHOTS) await what.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
export const until = async (what, look, now = async () => '') => {
  for (let i = 0; i < 50; i++) { if (await look()) return; await new Promise((r) => setTimeout(r, 200)); }
  assert.fail(`never happened: ${what} ${JSON.stringify(await now())}`);
};
