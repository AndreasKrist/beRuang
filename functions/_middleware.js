/**
 * Sends www.getberuang.com to getberuang.com for good, keeping the path and query.
 * Pages can't do this in `_redirects`, which only matches paths. Every other host
 * goes straight on to the static files.
 */
export function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname !== 'www.getberuang.com') return next();
  url.hostname = 'getberuang.com';
  url.protocol = 'https:';
  url.port = '';
  return new Response(null, {
    status: 301,
    headers: { Location: url.toString(), 'Cache-Control': 'public, max-age=3600' },
  });
}
