import { getLanguage } from '../i18n/translations.ts';
import { translate } from '../i18n/serverMessages.ts';
const KNOWN: Record<string, string> = {
  UNAUTHORIZED: 'Your session ended. Please sign in again.',
  FORBIDDEN: 'You don’t have permission to access that.',
};

/** What the server said, in its own English. For code that has to know which problem it is. */
export function serverMessage(err: unknown, fallback = 'That didn’t save. Please try again.'): string {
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

/** Turns a server or network error into one sentence a person can act on, in their language. */
export function friendlyError(err: unknown, fallback?: string): string {
  const message = serverMessage(err, fallback);
  return getLanguage() === 'id' ? translate(message) ?? message : message;
}
