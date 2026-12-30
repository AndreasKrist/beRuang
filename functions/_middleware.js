import { answerMcpSite, isMcpSite } from './_mcpSite.js';

/**
 * What Pages can't do in `_redirects` or `_headers`:
 *
 * - www.getberuang.com goes to getberuang.com for good, keeping the path and query.
 * - A build file that isn't there is a 404 that nobody stores. Pages answers with the app's
 *   page instead, and `/assets/*` is marked as never changing. So a request that came just
 *   before a deploy had reached every server would leave a page in place of a script, in
 *   Cloudflare's cache or in a browser, for a year.
 * - mcp.getberuang.com is not the app but the address for Claude (`_mcpSite.js`).
 */
export async function onRequest({ request, next, env }) {
  const url = new URL(request.url);
  if (isMcpSite(url, env)) return answerMcpSite({ request, next, env });
  if (url.hostname === 'www.getberuang.com') {
    url.hostname = 'getberuang.com';
    url.protocol = 'https:';
    url.port = '';
    return new Response(null, {
      status: 301,
      headers: { Location: url.toString(), 'Cache-Control': 'public, max-age=3600' },
    });
  }
  const response = await next();
  if (url.pathname.startsWith('/assets/') && /text\/html/i.test(response.headers.get('content-type') ?? '')) {
    return new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  return response;
}
