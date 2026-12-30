/**
 * mcp.getberuang.com: the address people give Claude (docs/claude-connector.md). The server itself is in Convex, whose
 * plan has no domains of our own, so this passes on the few addresses it has and nothing else. The app isn't here.
 */
const HOST = 'mcp.getberuang.com';
const UPSTREAM = 'https://fiery-chinchilla-634.convex.site';

const PASSED_ON = new Set([
  '/mcp', '/authorize', '/token', '/register', '/revoke',
  '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server',
]);
const FILES = new Set(['/favicon.ico', '/icon-512.png', '/beruang-icon.svg', '/apple-touch-icon.png', '/robots.txt']);
/** Not the cookies: a browser on /authorize sends the session of the app along, and that is nobody's business here. */
const HEADERS = ['Accept', 'Authorization', 'Content-Type', 'Mcp-Protocol-Version', 'Mcp-Session-Id', 'User-Agent'];

const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' };

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>beRuang for Claude</title>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48 64x64 128x128">
<link rel="icon" type="image/png" sizes="512x512" href="/icon-512.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<style>body{font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;line-height:1.5;color:#16161A;background:#FAF7F0}h1{font-size:22px}a{color:#2653F5}</style>
</head>
<body>
<img src="/beruang-icon.svg" width="64" height="64" alt="">
<h1>beRuang for Claude</h1>
<p>This address is for Claude, not for reading. To connect it, open <a href="https://app.getberuang.com/#settings">Settings in beRuang</a> and look for Claude.</p>
<p lang="id">Alamat ini untuk Claude, bukan untuk dibaca. Untuk menyambungkannya, buka <a href="https://app.getberuang.com/#settings">Pengaturan di beRuang</a> lalu cari bagian Claude.</p>
</body>
</html>`;

const problem = (status, error) => new Response(JSON.stringify({ error }), {
  status, headers: { ...SAFE, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' },
});

/** `env` only has other addresses while testing on one computer. */
export const isMcpSite = (url, env) => url.hostname === (env?.MCP_HOST || HOST);

export async function answerMcpSite({ request, next, env }) {
  const url = new URL(request.url);
  if (PASSED_ON.has(url.pathname)) {
    const headers = new Headers();
    for (const name of HEADERS) { const value = request.headers.get(name); if (value) headers.set(name, value); }
    // Convex only sees Cloudflare. It needs to know which address was asked, and who to slow down (convex/oauthRules.ts).
    headers.set('Beruang-Via', 'mcp');
    headers.set('Beruang-Client', request.headers.get('CF-Connecting-IP') ?? '');
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body;
    try {
      const answer = await fetch(`${env?.MCP_UPSTREAM || UPSTREAM}${url.pathname}${url.search}`, { method: request.method, headers, body, redirect: 'manual', ...(body ? { duplex: 'half' } : {}) });
      const passed = new Response(answer.body, answer);
      for (const [name, value] of Object.entries(SAFE)) passed.headers.set(name, value);
      return passed;
    } catch {
      return problem(502, 'temporarily_unavailable');
    }
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return problem(404, 'not_found');
  if (FILES.has(url.pathname)) return next();
  if (url.pathname === '/') {
    return new Response(request.method === 'HEAD' ? null : PAGE, { headers: {
      ...SAFE, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    } });
  }
  return problem(404, 'not_found');
}
