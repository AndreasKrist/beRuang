import { cookieDomainForHost } from './routes.ts';

/** Small values every getberuang.com subdomain reads. On other hosts they stay on that host. */

export function readCookie(name: string): string {
  if (typeof document === 'undefined' || !document.cookie) return '';
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) continue;
    try {
      return decodeURIComponent(trimmed.slice(prefix.length));
    } catch {
      return trimmed.slice(prefix.length);
    }
  }
  return '';
}

export function cookieText(name: string, value: string, maxAgeSeconds: number, host: string, https: boolean): string {
  const domain = cookieDomainForHost(host);
  return `${name}=${encodeURIComponent(value)}${domain ? `; Domain=${domain}` : ''}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${https ? '; Secure' : ''}`;
}

export function writeSharedCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  document.cookie = cookieText(name, value, maxAgeSeconds, window.location.hostname, window.location.protocol === 'https:');
}
