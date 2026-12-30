export type AppRoute = 'home' | 'admin' | 'share' | 'invite' | 'design_share' | 'connect' | 'not_found';

export type AppSurface = 'landing' | 'app' | 'design' | 'admin' | 'unified';

export const ROOT_DOMAIN = 'getberuang.com';

export const SURFACE_ORIGINS: Record<Exclude<AppSurface, 'unified'>, string> = {
  landing: `https://${ROOT_DOMAIN}`,
  app: `https://app.${ROOT_DOMAIN}`,
  design: `https://design.${ROOT_DOMAIN}`,
  admin: `https://admin.${ROOT_DOMAIN}`,
};

/**
 * Classifies the current hostname into a dedicated product surface on `getberuang.com`:
 * - `getberuang.com` / `www.getberuang.com` -> marketing landing page
 * - `app.getberuang.com` -> main workspace app
 * - `design.getberuang.com` -> dedicated Design studio & editor
 * - `admin.getberuang.com` -> standalone Admin console
 * - localhost / preview domains (`*.pages.dev`) -> `'unified'` (single-origin SPA)
 */
export function resolveHostSurface(hostname: string): AppSurface {
  const host = hostname.trim().toLowerCase().replace(/:\d+$/, '');
  if (host === ROOT_DOMAIN || host === `www.${ROOT_DOMAIN}`) return 'landing';
  if (host === `app.${ROOT_DOMAIN}`) return 'app';
  if (host === `design.${ROOT_DOMAIN}`) return 'design';
  if (host === `admin.${ROOT_DOMAIN}`) return 'admin';
  return 'unified';
}

/** True when running on `getberuang.com` or any of its subdomains. */
export function isMultiHostDomain(hostname: string): boolean {
  return resolveHostSurface(hostname) !== 'unified';
}

/** Returns `.getberuang.com` for shared cross-subdomain auth cookies, or `null` on localhost / preview hosts. */
export function cookieDomainForHost(hostname: string): string | null {
  return isMultiHostDomain(hostname) ? `.${ROOT_DOMAIN}` : null;
}

/**
 * Builds an absolute cross-subdomain URL when running on `*.getberuang.com`.
 * Returns `null` on `localhost` / preview hosts so local development stays single-origin.
 */
export function surfaceUrl(
  target: Exclude<AppSurface, 'unified'>,
  pathAndQuery = '/',
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
): string | null {
  if (!isMultiHostDomain(hostname)) return null;
  const suffix = pathAndQuery.startsWith('/') || pathAndQuery.startsWith('?')
    ? (pathAndQuery.startsWith('?') ? `/${pathAndQuery}` : pathAndQuery)
    : `/${pathAndQuery}`;
  return `${SURFACE_ORIGINS[target]}${suffix}`;
}

/** Canonical origin for public design share links (`https://design.getberuang.com` in production). */
export function designShareOrigin(
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
  currentOrigin = typeof window !== 'undefined' ? window.location.origin : '',
): string {
  return isMultiHostDomain(hostname) ? SURFACE_ORIGINS.design : currentOrigin;
}

/** Canonical origin for space invite links (`https://app.getberuang.com` in production). */
export function appOriginForHost(
  hostname = typeof window !== 'undefined' ? window.location.hostname : '',
  currentOrigin = typeof window !== 'undefined' ? window.location.origin : '',
): string {
  return isMultiHostDomain(hostname) ? SURFACE_ORIGINS.app : currentOrigin;
}

/**
 * Classifies the browser pathname into a known SPA route or `not_found`.
 * Static pages (`/privacy`, `/terms`) are served directly by Cloudflare Pages
 * before the SPA fallback.
 */
export function resolvePathname(pathname: string): AppRoute {
  const normalized = pathname.trim().replace(/\/+$/, '') || '/';
  if (normalized === '/' || normalized === '/index.html') return 'home';
  if (normalized === '/admin') return 'admin';
  if (normalized === '/share') return 'share';
  if (normalized === '/connect') return 'connect';
  if (/^\/invite\/[a-zA-Z0-9_-]{8,96}$/.test(normalized)) return 'invite';
  if (/^\/design-share\/[a-zA-Z0-9_-]{16,96}$/.test(normalized)) return 'design_share';
  return 'not_found';
}

/** Routes that belong to the signed-in workspace shell and may sync query params to the address bar. */
export function shouldSyncWorkspaceUrl(route: AppRoute): boolean {
  return route === 'home' || route === 'admin';
}

export function extractInviteToken(pathname: string): string | null {
  const match = /^\/invite\/([a-zA-Z0-9_-]{8,96})\/?$/.exec(pathname.trim());
  return match ? match[1] : null;
}

export function extractDesignShareToken(pathname: string): string | null {
  const match = /^\/design-share\/([a-zA-Z0-9_-]{16,96})\/?$/.exec(pathname.trim());
  return match ? match[1] : null;
}
