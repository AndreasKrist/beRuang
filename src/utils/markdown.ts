/*
 * A small part of Markdown, for texts that Claude wrote. It only gives plain pieces of data: HTML in the text stays text,
 * and only http and https addresses become links. `MarkdownText.tsx` shows the pieces.
 */
import { safeHttpUrl } from './safeUrl.ts';

export type Inline = { type: 'text' | 'code'; text: string } | { type: 'strong' | 'em' | 'del'; parts: Inline[] } | { type: 'link'; url: string; parts: Inline[] };
export interface ListItem { depth: number; mark: string | null; done: boolean | null; parts: Inline[] }
export type Block =
  | { type: 'heading' | 'text' | 'quote'; parts: Inline[] }
  | { type: 'list'; items: ListItem[] }
  | { type: 'code'; text: string }
  | { type: 'table'; rows: Inline[][][] }
  | { type: 'line' };

/** What comes first in a line: code, a link, a bare address, or marks around words. No lookbehind, for older Safari. */
const PIECE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!?\[([^[\]]*)\]\(\s*<?([^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>"'`]+)|\*\*(\S|\S[\s\S]*?\S)\*\*|~~(\S|\S[\s\S]*?\S)~~|\*([^\s*]|[^\s*][^*]*[^\s*])\*|__(\S|\S[\s\S]*?\S)__|_([^\s_]|[^\s_][^_]*[^\s_])_/;
const isWord = (c: string | undefined) => Boolean(c && /[\p{L}\p{N}_]/u.test(c));

export function readInline(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  const say = (words: string) => {
    if (!words) return;
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += words;
    else out.push({ type: 'text', text: words });
  };
  let rest = text;
  let before: string | undefined;
  while (rest) {
    const m = depth < 6 ? PIECE.exec(rest) : null;
    if (!m) { say(rest); break; }
    say(rest.slice(0, m.index));
    const previous = m.index ? rest[m.index - 1] : before;
    let used = m[0].length;
    const inside = (words: string) => readInline(words, depth + 1);
    const underscored = m[9] ?? m[10];
    if (m[2] !== undefined) out.push({ type: 'code', text: m[2].trim() || m[2] });
    else if (m[4] !== undefined) {
      const url = /^https?:/i.test(m[4]) ? safeHttpUrl(m[4]) : undefined;
      if (url) out.push({ type: 'link', url, parts: m[3] ? inside(m[3]) : [{ type: 'text', text: m[4] }] });
      else say(m[3] || m[4]);
    } else if (m[5] !== undefined) {
      // A full stop or a bracket after an address isn't part of it.
      let address = m[5].replace(/[.,;:!?*_~]+$/, '');
      if (address.endsWith(')') && !address.includes('(')) address = address.replace(/\)+$/, '');
      const url = safeHttpUrl(address);
      if (url) out.push({ type: 'link', url, parts: [{ type: 'text', text: address }] }); else say(address);
      used = address.length;
    } else if (underscored !== undefined && (isWord(previous) || isWord(rest[m.index + used]))) {
      // snake_case_names keep their marks.
      say(rest[m.index]);
      used = 1;
    } else if (m[6] !== undefined || m[9] !== undefined) out.push({ type: 'strong', parts: inside(m[6] ?? m[9]) });
    else if (m[7] !== undefined) out.push({ type: 'del', parts: inside(m[7]) });
    else out.push({ type: 'em', parts: inside(m[8] ?? m[10]) });
    before = rest[m.index + used - 1];
    rest = rest.slice(m.index + used);
  }
  return out;
}

const ITEM = /^(\s*)(?:([-*+])|(\d{1,4})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const RULE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => readInline(c.trim()));

export function readMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  const starts = (line: string) => !line.trim() || /^\s*(```|~~~|#{1,6}\s|>)/.test(line) || RULE.test(line) || ITEM.test(line);
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (!line.trim()) { i++; continue; }
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence); i++) code.push(lines[i]);
      i++;
      blocks.push({ type: 'code', text: code.join('\n') });
    } else if (/^\s*#{1,6}\s/.test(line)) {
      blocks.push({ type: 'heading', parts: readInline(line.replace(/^\s*#{1,6}\s+/, '').replace(/\s+#+\s*$/, '')) });
      i++;
    } else if (RULE.test(line)) {
      blocks.push({ type: 'line' });
      i++;
    } else if (/^\s*>/.test(line)) {
      const said: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) said.push(lines[i].replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', parts: readInline(said.join('\n')) });
    } else if (ITEM.test(line)) {
      const items: (Omit<ListItem, 'parts'> & { text: string })[] = [];
      const indents: number[] = [];
      for (; i < lines.length; i++) {
        const m = ITEM.exec(lines[i]);
        if (m && !RULE.test(lines[i])) {
          const indent = m[1].replaceAll('\t', '    ').length;
          while (indents.length && indents[indents.length - 1] > indent) indents.pop();
          if (!indents.length || indents[indents.length - 1] < indent) indents.push(indent);
          items.push({ depth: Math.min(indents.length - 1, 4), mark: m[3] ? `${m[3]}.` : null, done: m[4] === undefined ? null : m[4] !== ' ', text: m[5] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i])) items[items.length - 1].text += `\n${lines[i].trim()}`;
        else if (!lines[i].trim() && ITEM.test(lines[i + 1] ?? '')) continue;
        else break;
      }
      blocks.push({ type: 'list', items: items.map(({ text, ...item }) => ({ ...item, parts: readInline(text) })) });
    } else if (line.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1] ?? '')) {
      const rows = [cells(line)];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      blocks.push({ type: 'table', rows });
    } else {
      const said = [line.trim()];
      for (i++; i < lines.length && !starts(lines[i]); i++) said.push(lines[i].trim());
      blocks.push({ type: 'text', parts: readInline(said.join('\n')) });
    }
  }
  return blocks;
}
