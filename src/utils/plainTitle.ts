/**
 * Marks around words, with the text to keep in `$<text>`. Single marks and
 * underscores only count at the edge of a word, so 2*3*4 and snake_case stay.
 * No lookbehind here: older Safari can't even load a file that has one.
 */
const WRAPPED: [RegExp, string][] = [
  [/(`{1,3})([^`]+)\1/g, '$2'],
  [/(\*\*\*|\*\*|~~)(\S|\S.*?\S)\1/g, '$2'],
  [/(^|[^\p{L}\p{N}_])(___|__|_)(\S|\S.*?\S)\2(?![\p{L}\p{N}_])/gu, '$1$3'],
  [/(^|[^\p{L}\p{N}*])\*([^\s*]|[^\s*][^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1$2'],
];
/** An escaped mark was meant to be read, so it is set aside while the others are removed. */
const ASIDE = 0xe000;

/**
 * One line of text without its markdown marks, for the places that show a title
 * as plain text. `#tag` isn't a heading, so it stays.
 */
export function plainTitle(text: string | null | undefined): string {
  let line = (text ?? '').trim();
  if (!/[*_`~#>[\]\\+-]/.test(line)) return line;
  line = line
    .replace(/\\([\\`*_{}[\]()#+\-.!~>])/g, (_, mark: string) => String.fromCharCode(ASIDE + mark.charCodeAt(0)))
    .replace(/^(?:>\s*)+/, '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/\s+#{1,6}$/, '')
    .replace(/^[-*+]\s+(?=\S)/, '')
    .replace(/^\[[ xX]?\]\s+/, '')
    .replace(/\[\[([^[\]\r\n]+)\]\]/g, (_, inner: string) => inner.trim())
    .replace(/!?\[([^[\]]*)\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/g, '$1');
  for (const [mark, kept] of WRAPPED) line = line.replace(mark, kept);
  return line.replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - ASIDE)).trim();
}
