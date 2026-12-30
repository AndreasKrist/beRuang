/*
 * The rules for connecting Claude (docs/claude-connector.md), without a database so that they can be tested alone.
 * They follow OAuth 2.1 and https://claude.com/docs/connectors/building/authentication.
 */

export const READ = 'beruang.read';
export const WRITE_NOTES = 'beruang.notes.write';
/** Adding and changing things, never deleting. Connections from before this existed don't have it, and keep working. */
export const WRITE = 'beruang.write';
const OFFLINE = 'offline_access';
export type McpScope = typeof READ | typeof WRITE_NOTES | typeof WRITE;
export const MCP_SCOPES: McpScope[] = [READ, WRITE_NOTES, WRITE];

export const REQUEST_TTL_MS = 10 * 60_000;
export const CODE_TTL_MS = 5 * 60_000;
export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 60 * 24 * 60 * 60_000;
export const DOCUMENT_TTL_MS = 24 * 60 * 60_000;
export const UNUSED_CLIENT_TTL_MS = 7 * 24 * 60 * 60_000;

const origin = (raw: string | undefined): string => (raw ?? '').trim().replace(/\/+$/, '');
/** Where this server answers, by Convex itself. It stays, for everyone who connected with it. */
const ownSite = (): string => origin(process.env.CONVEX_SITE_URL);
/** Our own domain in front of it (`functions/_mcpSite.js`), once `MCP_ORIGIN` says that it is there. */
const frontSite = (): string => origin(process.env.MCP_ORIGIN);
/** The address to give to people. */
export const mcpUrl = (): string => `${frontSite() || ownSite()}/mcp`;

/**
 * The address a request was sent to. Everything the answer says about addresses has to begin with it: Claude compares.
 * Anyone can say they came through our domain, but that only gets them our own address back.
 */
export const siteOf = (request: Request): string => (request.headers.get('Beruang-Via') === 'mcp' && frontSite()) || ownSite();

/** Who sent it, by the word of our domain: Convex itself only sees Cloudflare then. Undefined when it came directly. */
export const senderOf = (request: Request): string | undefined => {
  if (request.headers.get('Beruang-Via') !== 'mcp') return undefined;
  const ip = request.headers.get('Beruang-Client') ?? '';
  return /^[0-9a-f.:]{3,45}$/i.test(ip) ? ip : 'unknown';
};

const CLAUDE_CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1'];

function readAddress(raw: string): URL | null {
  if (!raw || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password || raw.includes('#') ? null : url;
  } catch {
    return null;
  }
}

/** A program on the person's own computer, like Claude Code. Its port is a different one every time. */
export function isLoopback(raw: string): boolean {
  const url = readAddress(raw);
  return Boolean(url && url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname));
}

/** Codes only ever go to Claude itself or to the person's own computer, whatever a program says about itself. */
export const isAllowedRedirect = (raw: string): boolean => CLAUDE_CALLBACKS.includes(raw) || isLoopback(raw);

const withoutPort = (raw: string): string => { const url = new URL(raw); url.port = ''; return url.toString(); };

/** Whether a program may be sent back there: allowed at all, and one it told us before. */
export function matchesRedirect(asked: string, known: string[]): boolean {
  if (!isAllowedRedirect(asked)) return false;
  return known.some((k) => k === asked || (isLoopback(asked) && isLoopback(k) && withoutPort(k) === withoutPort(asked)));
}

/** A program whose id is the address of a document about it. Only Claude's own, so nobody can make this server visit other places. */
export function isDocumentId(clientId: string): boolean {
  const url = readAddress(clientId);
  return Boolean(url && url.protocol === 'https:' && !url.port && ['claude.ai', 'claude.com'].includes(url.hostname) && url.pathname.length > 1);
}

/** The scopes to ask the person for, or null when none of them exists here. Without any, everything. */
export function readScopes(raw: string | null): McpScope[] | null {
  const asked = (raw ?? '').split(/\s+/).filter(Boolean);
  if (!asked.filter((s) => s !== OFFLINE).length) return MCP_SCOPES;
  const known = MCP_SCOPES.filter((s) => asked.includes(s));
  return known.length ? known : null;
}

/** RFC 8707: the token is for this server and no other, whichever of its two addresses is used. */
export function isThisResource(raw: string | null): boolean {
  if (!raw) return true;
  try {
    const plain = (u: string) => new URL(u).toString().replace(/\/$/, '');
    return [ownSite(), frontSite()].some((site) => site !== '' && plain(raw) === plain(`${site}/mcp`));
  } catch {
    return false;
  }
}

export const isChallenge = (raw: string | null): raw is string => /^[A-Za-z0-9_-]{43}$/.test(raw ?? '');

/** The S256 challenge that belongs to a verifier, or null when it can't be a verifier. */
export async function challengeOf(verifier: string): Promise<string | null> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return null;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export const resourceMetadata = (site: string) => ({
  resource: `${site}/mcp`,
  authorization_servers: [site],
  scopes_supported: MCP_SCOPES,
  bearer_methods_supported: ['header'],
  resource_name: 'beRuang',
});

export const serverMetadata = (site: string) => ({
  issuer: site,
  authorization_endpoint: `${site}/authorize`,
  token_endpoint: `${site}/token`,
  registration_endpoint: `${site}/register`,
  revocation_endpoint: `${site}/revoke`,
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  scopes_supported: [...MCP_SCOPES, OFFLINE],
  client_id_metadata_document_supported: true,
});

const metadataAt = (site: string) => `resource_metadata="${site}/.well-known/oauth-protected-resource"`;
/** What starts the sign-in: Claude only looks at it on a 401. */
export const askToSignIn = (site: string): string => `Bearer ${metadataAt(site)}, scope="${MCP_SCOPES.join(' ')}"`;
/** On a 403, only for `add_task_note`: signed in, but allowed less than this needs. The tools for `WRITE` answer in words instead (`mcp.ts`). */
export const askForMore = (site: string): string => `Bearer error="insufficient_scope", scope="${READ} ${WRITE_NOTES}", ${metadataAt(site)}`;
