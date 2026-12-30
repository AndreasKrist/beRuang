import { clearDesignsAfterSignOut } from '../design/localDb.ts';
import { resolveHostSurface, SURFACE_ORIGINS, type AppSurface } from './routes.ts';
import { readCookie, writeSharedCookie } from './sharedCookie.ts';

/*
 * What an account leaves on a device, and removing it at sign-out.
 *
 * Each subdomain has its own storage and can only clear its own. Signing out writes the time into a
 * cookie they all read. A subdomain that hasn't cleaned up since then does so before it shows anything.
 */

const SIGNED_OUT_COOKIE = 'beruang_signed_out_at';
const CLEANED_KEY = 'beruang:cleaned-at';
const YEAR = 60 * 60 * 24 * 365;

/** Settings of the device rather than of a person, plus unfinished deletes, which hold only ids. */
const KEEP = new Set([
  CLEANED_KEY,
  'beruang:lang',
  'beruang:theme',
  'beruang:debug',
  'beruang:image-quality',
  'beruang:open-claude-in',
  'beruang:gfonts-catalog:v1',
  'beruang_pending_item_deletes_v1',
  'beruang_pending_space_deletes_v1',
]);

type KeyStore = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function clearAccountKeys(storage: KeyStore): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith('beruang') && !KEEP.has(key)) keys.push(key);
  }
  keys.forEach((key) => storage.removeItem(key));
}

export function needsCleaning(signedOutAt: string, cleanedAt: string | null): boolean {
  const out = Number(signedOutAt);
  return Number.isFinite(out) && out > 0 && out > (Number(cleanedAt) || 0);
}

export function markSignedOut(now = Date.now()): void {
  writeSharedCookie(SIGNED_OUT_COOKIE, String(now), YEAR);
}

/** Whether someone signed out since this subdomain last cleaned up. */
export function signedOutSinceCleaning(): boolean {
  try {
    return needsCleaning(readCookie(SIGNED_OUT_COOKIE), localStorage.getItem(CLEANED_KEY));
  } catch {
    return false;
  }
}

const within = (work: Promise<unknown>, ms: number): Promise<unknown> =>
  Promise.race([work.catch(() => {}), new Promise((done) => setTimeout(done, ms))]);

const deleteDatabase = (name: string): Promise<void> => new Promise((resolve) => {
  if (typeof indexedDB === 'undefined') { resolve(); return; }
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = () => resolve();
  req.onerror = () => resolve();
  req.onblocked = () => resolve();
});

const deleteCaches = async (): Promise<void> => {
  if (typeof caches === 'undefined') return;
  await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
};

/** Clears this subdomain if someone signed out since the last time. The first part happens at once. */
export async function purgeAfterSignOut(): Promise<void> {
  if (!signedOutSinceCleaning()) return;
  const signedOutAt = readCookie(SIGNED_OUT_COOKIE);
  try {
    clearAccountKeys(localStorage);
  } catch {
    // Storage can be blocked; then there is nothing in it either.
  }
  await within(Promise.all([deleteDatabase('beruang_workspace_v3'), clearDesignsAfterSignOut(), deleteCaches()]), 4000);
  try {
    localStorage.setItem(CLEANED_KEY, signedOutAt);
  } catch {
    // Nothing was stored, so there's nothing to remember.
  }
}

type Stop = Exclude<AppSurface, 'unified'>;
const STOPS: Stop[] = ['app', 'design', 'admin', 'landing'];
const pageOf = (stops: Stop[]): string => `${SURFACE_ORIGINS[stops[0]]}/signout#${stops.join(',')}`;

/** First address of the round through the other subdomains, ending where it began. Null outside getberuang.com. */
export function signOutRound(hostname: string): string | null {
  const here = resolveHostSurface(hostname);
  if (here === 'unified') return null;
  return pageOf([...STOPS.filter((s) => s !== here), here]);
}

/** Where the sign-out page goes next. The last stop is a normal visit. */
export function stopAfter(location: Pick<Location, 'hostname' | 'hash'>): string | null {
  const here = resolveHostSurface(location.hostname);
  const stops = location.hash.slice(1).split(',').filter((s): s is Stop => (STOPS as string[]).includes(s));
  if (here === 'unified' || stops[0] !== here || stops.length < 2) return null;
  const rest = stops.slice(1);
  return rest.length === 1 ? `${SURFACE_ORIGINS[rest[0]]}/` : pageOf(rest);
}
