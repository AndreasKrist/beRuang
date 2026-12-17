const KNOWN: Record<string, string> = {
  UNAUTHORIZED: 'Your session ended. Please sign in again.',
  FORBIDDEN: 'You don’t have permission to access that.',
};

/** Turns a server or network error into one sentence a person can act on. */
export function friendlyError(err: unknown, fallback = 'That didn’t save. Please try again.'): string {
  // Expected failures arrive as a ConvexError, which carries its message in `data`.
  const data = (err as { data?: unknown } | null)?.data;
  let text = typeof data === 'string' ? data : err instanceof Error ? err.message : '';
  text = text
    .replace(/^\[CONVEX [^\]]*\]\s*/, '')
    .replace(/^\[Request ID: [^\]]*\]\s*/, '')
    .replace(/^Server Error\s*/, '')
    .replace(/^Uncaught (?:\w*Error:\s*)?/, '')
    .split('\n')[0]
    .replace(/\s+at \w+ \(.*$/, '')
    .trim();
  if (!text || text === 'Called by client' || /^ArgumentValidationError|^Failed to fetch/.test(text)) return fallback;
  return KNOWN[text] ?? text;
}
