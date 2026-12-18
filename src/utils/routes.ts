export type AppRoute = 'home' | 'admin' | 'share' | 'not_found';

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
  return 'not_found';
}
