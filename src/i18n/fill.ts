/**
 * Puts values into a text. `{count}` is the value itself, and
 * `{count|item|items}` picks the word that goes with the number.
 */
export function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (all, name: string, one?: string, many?: string) => {
    const value = vars[name];
    if (value === undefined) return all;
    if (many === undefined) return String(value);
    return Number(value) === 1 ? one! : many;
  });
}
