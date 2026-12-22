export interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const CHUNK_RELOAD_KEY = 'beruang:chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

export type DesignLoadFailureKind = 'chunk' | 'data';
export type DesignLoadRetryAction = 'reload' | 'retry' | 'error';

function defaultSessionStorage(): SimpleStorage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/** Read-only check for whether a cooldown-guarded chunk reload is currently allowed. */
export function canAttemptChunkReload(
  storage: SimpleStorage | null = defaultSessionStorage(),
  now = Date.now(),
  cooldownMs = CHUNK_RELOAD_COOLDOWN_MS,
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(CHUNK_RELOAD_KEY);
    const last = raw ? Number(raw) : 0;
    if (Number.isFinite(last) && last > 0 && now - last < cooldownMs) return false;
    return true;
  } catch {
    return false;
  }
}

/** Records a reload attempt timestamp so subsequent failures cannot reload-loop. */
export function markChunkReloadAttempt(
  storage: SimpleStorage | null = defaultSessionStorage(),
  now = Date.now(),
): void {
  if (!storage) return;
  try {
    storage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    // Ignore private-browsing storage restrictions.
  }
}

/** Returns true if a stale-deploy chunk error is allowed to trigger a single page reload (and records it). */
export function shouldAttemptChunkReload(
  storage: SimpleStorage | null = defaultSessionStorage(),
  now = Date.now(),
  cooldownMs = CHUNK_RELOAD_COOLDOWN_MS,
): boolean {
  if (!canAttemptChunkReload(storage, now, cooldownMs)) return false;
  markChunkReloadAttempt(storage, now);
  return true;
}

/** Detects dynamic import / Vite chunk errors commonly caused by a stale index.html after deploy. */
export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|MIME type/i.test(msg);
}

/**
 * Pure decision rule for automatic recovery on Design tab load failure:
 * - At most 1 automatic retry per page load (`autoRetriesUsed < 1`).
 * - For chunk/preload failures: do a cooldown-guarded reload when allowed; otherwise fall back to error (never loop).
 * - For data (or non-chunk) failures: silently retry once when `autoRetriesUsed < 1`; on the second failure, show error.
 */
export function decideDesignLoadRetry(params: {
  kind: DesignLoadFailureKind;
  autoRetriesUsed: number;
  canReload: boolean;
  isChunkError?: boolean;
}): DesignLoadRetryAction {
  if (params.autoRetriesUsed >= 1) return 'error';
  if (params.kind === 'chunk' && params.isChunkError !== false) {
    return params.canReload ? 'reload' : 'error';
  }
  return 'retry';
}

let pageDesignAutoRetries = 0;

/** How many automatic Design-tab retries have already been consumed in this page load. */
export function getPageDesignAutoRetries(): number {
  return pageDesignAutoRetries;
}

/** Consumes one automatic Design-tab retry slot for the current page load. */
export function consumePageDesignAutoRetry(): number {
  pageDesignAutoRetries += 1;
  return pageDesignAutoRetries;
}

/** Resets page-load retry counter (used by tests). */
export function resetPageDesignAutoRetries(): void {
  pageDesignAutoRetries = 0;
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
