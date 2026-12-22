export interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const CHUNK_RELOAD_KEY = 'beruang:chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

/** Returns true if a stale-deploy chunk error is allowed to trigger a single page reload. */
export function shouldAttemptChunkReload(
  storage: SimpleStorage | null = defaultSessionStorage(),
  now = Date.now(),
  cooldownMs = CHUNK_RELOAD_COOLDOWN_MS,
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(CHUNK_RELOAD_KEY);
    const last = raw ? Number(raw) : 0;
    if (Number.isFinite(last) && last > 0 && now - last < cooldownMs) return false;
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

function defaultSessionStorage(): SimpleStorage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Retries a dynamic chunk import once after a short delay to ride out transient network blips. */
export async function importWithRetry<T>(
  loader: () => Promise<T>,
  retries = 1,
  delayMs = 500,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (attempt < retries && delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError;
}

/** Pure rule for whether the Design list's slow-load timeout should run. */
export function shouldRunDesignListTimeout(params: {
  openId: string | null;
  designsLoaded: boolean;
  failed: boolean;
}): boolean {
  return !params.openId && !params.designsLoaded && !params.failed;
}
