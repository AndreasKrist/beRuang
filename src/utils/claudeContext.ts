/** How long the text about someone, and the brief of a space, can be. For the app and the server. */
export const CONTEXT_CHARS = { me: 4000, space: 6000 };

/** The text with a suggestion in it: at the end, or in place of a passage. Null when that passage isn't there exactly once. */
export function putIn(now: string, text: string, replaces?: string): string | null {
  if (!replaces) return now.trim() ? `${now.trimEnd()}\n\n${text}` : text;
  const at = now.indexOf(replaces);
  if (at < 0 || now.indexOf(replaces, at + 1) >= 0) return null;
  return now.slice(0, at) + text + now.slice(at + replaces.length);
}
