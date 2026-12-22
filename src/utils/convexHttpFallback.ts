/**
 * Plain HTTPS fallback for Convex queries, mutations, and actions when the
 * real-time WebSocket stalls or is blocked (flaky mobile networks, proxies,
 * idle tab resume). Uses Convex's standard public `/api/query`, `/api/mutation`,
 * and `/api/action` endpoints with `cache: 'no-store'` so plans and data never
 * return stale cached responses.
 */

export interface ConvexHttpResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function getConvexHttpBaseUrl(): string {
  const raw = (import.meta.env.VITE_CONVEX_URL as string | undefined)?.trim();
  return raw ? raw.replace(/\/$/, '') : '';
}

async function callConvexHttpEndpoint<T>(
  endpoint: 'query' | 'mutation' | 'action',
  path: string,
  args: Record<string, unknown>,
  timeoutMs: number,
  opts?: { keepalive?: boolean }
): Promise<ConvexHttpResult<T>> {
  const baseUrl = getConvexHttpBaseUrl();
  if (!baseUrl) return { ok: false, error: 'Missing Convex URL' };

  const keepalive = Boolean(opts?.keepalive);
  const controller = keepalive ? null : new AbortController();
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${baseUrl}/api/${endpoint}`, {
      method: 'POST',
      cache: 'no-store',
      keepalive,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
      },
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        path,
        args,
        format: 'json',
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      status?: string;
      value?: T;
      errorMessage?: string;
      errorData?: unknown;
    };
    if (json.status === 'success') {
      return { ok: true, value: json.value };
    }
    const dataMsg = typeof json.errorData === 'string' && json.errorData.trim()
      ? json.errorData.trim()
      : null;
    return {
      ok: false,
      error: dataMsg || json.errorMessage || `${endpoint} failed`,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Request timed out. Please try again.'
          : err instanceof Error
            ? err.message
            : 'Network error',
    };
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

export function queryConvexOverHttp<T>(
  path: string,
  args: Record<string, unknown>,
  timeoutMs = 8000
): Promise<ConvexHttpResult<T>> {
  return callConvexHttpEndpoint<T>('query', path, args, timeoutMs);
}

export function mutateConvexOverHttp<T>(
  path: string,
  args: Record<string, unknown>,
  timeoutMs = 12000,
  opts?: { keepalive?: boolean }
): Promise<ConvexHttpResult<T>> {
  return callConvexHttpEndpoint<T>('mutation', path, args, timeoutMs, opts);
}

export function actionConvexOverHttp<T>(
  path: string,
  args: Record<string, unknown>,
  timeoutMs = 25000
): Promise<ConvexHttpResult<T>> {
  return callConvexHttpEndpoint<T>('action', path, args, timeoutMs);
}

/**
 * Strips `undefined` values from an argument object so Convex JSON HTTP API
 * receives identical arguments to the WebSocket SDK.
 */
function stripUndefinedDeep(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.filter((v) => v !== undefined).map(stripUndefinedDeep);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v);
    }
    return out;
  }
  return val;
}

export function cleanConvexArgs<T extends Record<string, unknown>>(args: T): Record<string, unknown> {
  return stripUndefinedDeep(args) as Record<string, unknown>;
}
