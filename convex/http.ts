import { httpRouter } from 'convex/server';
import { notAllowed, post } from './mcp';
import { aboutResource, aboutServer, authorize, preflight, register, revoke, token } from './oauth';

/* The addresses for Claude, on `CONVEX_SITE_URL` and through `functions/_mcpSite.js` on our own domain. How they work together: docs/claude-connector.md. */

const http = httpRouter();
const both = (path: string, method: 'GET' | 'POST', handler: typeof post) => {
  http.route({ path, method, handler });
  http.route({ path, method: 'OPTIONS', handler: preflight });
};

both('/mcp', 'POST', post);
http.route({ path: '/mcp', method: 'GET', handler: notAllowed });
http.route({ path: '/mcp', method: 'DELETE', handler: notAllowed });

both('/.well-known/oauth-protected-resource', 'GET', aboutResource);
both('/.well-known/oauth-protected-resource/mcp', 'GET', aboutResource);
both('/.well-known/oauth-authorization-server', 'GET', aboutServer);

http.route({ path: '/authorize', method: 'GET', handler: authorize });
both('/register', 'POST', register);
both('/token', 'POST', token);
both('/revoke', 'POST', revoke);

export default http;
