/**
 * Pure state-transition helpers for `useResilientQuery` so live WebSocket values,
 * reconnects, and HTTP fallback refetches can never flash stale cached numbers
 * or apply out-of-order HTTP responses.
 */

export interface ResilientQuerySnapshot<T> {
  argsKey: string;
  value: T | undefined;
  /** Monotonic sequence of the latest HTTP fallback request issued for `argsKey`. */
  latestHttpSeq: number;
}

export function createResilientSnapshot<T>(argsKey: string): ResilientQuerySnapshot<T> {
  return { argsKey, value: undefined, latestHttpSeq: 0 };
}

/**
 * Selects the authoritative value to display:
 * - Always prefers live WebSocket data when present (and records it as latest known).
 * - If live momentarily drops to `undefined` for the same `argsKey`, keeps the last
 *   known value instead of flashing `undefined` or an older cached HTTP value.
 * - Resets cleanly whenever `argsKey` changes or becomes `'skip'`.
 */
export function resolveResilientDisplay<T>(
  prev: ResilientQuerySnapshot<T>,
  argsKey: string,
  live: T | undefined
): ResilientQuerySnapshot<T> {
  if (argsKey === 'skip') {
    return prev.argsKey === 'skip' && prev.value === undefined
      ? prev
      : { argsKey: 'skip', value: undefined, latestHttpSeq: prev.latestHttpSeq + 1 };
  }
  const sameArgs = prev.argsKey === argsKey;
  if (live !== undefined) {
    // Same value, same object. A new one each time would make the hook render forever.
    if (sameArgs && Object.is(prev.value, live)) return prev;
    return {
      argsKey,
      value: live,
      latestHttpSeq: sameArgs ? prev.latestHttpSeq : prev.latestHttpSeq + 1,
    };
  }
  if (!sameArgs) {
    return { argsKey, value: undefined, latestHttpSeq: prev.latestHttpSeq + 1 };
  }
  return prev;
}

/**
 * Applies an HTTP fallback response ONLY when:
 * - `argsKey` still matches,
 * - `seq` matches the latest issued HTTP request (drops out-of-order stale responses),
 * - and live WebSocket data is NOT currently authoritative (`live === undefined`).
 */
export function applyResilientHttpResult<T>(
  current: ResilientQuerySnapshot<T>,
  requestArgsKey: string,
  requestSeq: number,
  live: T | undefined,
  httpValue: T
): ResilientQuerySnapshot<T> {
  if (live !== undefined) return current;
  if (current.argsKey !== requestArgsKey) return current;
  if (current.latestHttpSeq !== requestSeq) return current;
  return { ...current, value: httpValue };
}
