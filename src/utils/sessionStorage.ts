import { cookieDomainForHost } from './routes';
import { readCookie, writeSharedCookie } from './sharedCookie';

export const SESSION_STORAGE_KEY = 'beruang_session_token_v1';
const SESSION_COOKIE_NAME = 'beruang_session_v1';
const SESSION_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

/**
 * Reads the persisted session token across `app.getberuang.com`, `design.getberuang.com`,
 * and `admin.getberuang.com` via the shared `.getberuang.com` cookie, with `localStorage`
 * fallback for localhost & preview deployments.
 */
export function readSessionToken(): string {
  const fromCookie = readCookie(SESSION_COOKIE_NAME);
  if (fromCookie) {
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, fromCookie);
    } catch {
      // ignore storage errors
    }
    return fromCookie;
  }
  try {
    const fromLocal = localStorage.getItem(SESSION_STORAGE_KEY) || '';
    if (fromLocal && typeof window !== 'undefined' && cookieDomainForHost(window.location.hostname)) {
      writeSessionToken(fromLocal);
    }
    return fromLocal;
  } catch {
    return '';
  }
}

/** Persists the session token to `localStorage` and (on `*.getberuang.com`) to a shared parent-domain cookie. */
export function writeSessionToken(token: string): void {
  if (!token) {
    clearSessionToken();
    return;
  }
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, token);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (cookieDomainForHost(window.location.hostname)) writeSharedCookie(SESSION_COOKIE_NAME, token, SESSION_COOKIE_MAX_AGE);
  }
}

/** Clears the session token from both `localStorage` and any `.getberuang.com` / host cookie. */
export function clearSessionToken(): void {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    const domain = cookieDomainForHost(window.location.hostname);
    if (domain) {
      document.cookie = `${SESSION_COOKIE_NAME}=; Domain=${domain}; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    }
  }
}
