/**
 * Plain HTTPS fallback for Convex queries when the real-time WebSocket stalls
 * or cannot connect (flaky mobile networks, corporate proxies, idle tab resume).
 * Uses Convex's standard public `/api/query` endpoint over HTTPS POST.
 */

export interface ConvexHttpQueryResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function getConvexHttpBaseUrl(): string {
  const raw = (import.meta.env.VITE_CONVEX_URL as string | undefined)?.trim();
  return raw ? raw.replace(/\/$/, '') : '';
}

export async function queryConvexOverHttp<T>(
  path: string,
  args: Record<string, unknown>,
  timeoutMs = 8000
): Promise<ConvexHttpQueryResult<T>> {
  const baseUrl = getConvexHttpBaseUrl();
  if (!baseUrl) return { ok: false, error: 'Missing Convex URL' };

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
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
    };
    if (json.status === 'success') {
      return { ok: true, value: json.value };
    }
    return { ok: false, error: json.errorMessage || 'Query failed' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function mutateConvexOverHttp<T>(
  path: string,
  args: Record<string, unknown>,
  timeoutMs = 8000
): Promise<ConvexHttpQueryResult<T>> {
  const baseUrl = getConvexHttpBaseUrl();
  if (!baseUrl) return { ok: false, error: 'Missing Convex URL' };

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/mutation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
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
    };
    if (json.status === 'success') {
      return { ok: true, value: json.value };
    }
    return { ok: false, error: json.errorMessage || 'Mutation failed' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    window.clearTimeout(timer);
  }
}
