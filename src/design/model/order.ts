/**
 * Fractional index: a string that sorts strictly between two others.
 * Digits are ASCII-ordered, and a key never ends in the zero digit, so there is always room below it.
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

export function orderBetween(before: string | null, after: string | null): string {
  const a = before ?? '';
  if (after !== null && a >= after) throw new Error(`Order keys are out of order: ${a} >= ${after}`);
  let key = '';
  let upper = after;
  for (let i = 0; ; i++) {
    const low = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const high = upper !== null && i < upper.length ? DIGITS.indexOf(upper[i]) : DIGITS.length;
    if (high - low > 1) {
      // Appending is by far the most common case: step by one so keys stay short.
      const mid = upper === null && i < a.length ? low + 1 : Math.floor((low + high) / 2);
      return key + DIGITS[mid];
    }
    key += DIGITS[low];
    if (high > low) upper = null;
  }
}

export function ordersBetween(before: string | null, after: string | null, count: number): string[] {
  if (count <= 0) return [];
  if (after === null) {
    const keys: string[] = [];
    let last = before;
    for (let i = 0; i < count; i++) keys.push(last = orderBetween(last, null));
    return keys;
  }
  const middle = Math.floor(count / 2);
  const mid = orderBetween(before, after);
  return [...ordersBetween(before, mid, middle), mid, ...ordersBetween(mid, after, count - middle - 1)];
}

/** Ids break ties, so two people inserting at the same spot still see the same order. */
export function byOrder(a: { order: string; id: string }, b: { order: string; id: string }): number {
  if (a.order !== b.order) return a.order < b.order ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
