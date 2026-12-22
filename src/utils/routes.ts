export type AppRoute = 'home' | 'admin' | 'share' | 'invite' | 'design_share' | 'not_found';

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
