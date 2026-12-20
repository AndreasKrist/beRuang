import { stripWikiBrackets } from './wikiLinks.ts';

export interface BearNoteRef {
  id: string;
  spaceId: string;
  title?: string;
  body?: string;
}

export type BearTextPart =
  | { type: 'text'; value: string }
  | { type: 'link'; title: string; target?: { id: string; spaceId: string } };

const WIKI_RE = /\[\[([^\[\]\r\n]{1,140})\]\]/g;

function normalizeTitle(s: string): string {
  return stripWikiBrackets(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Finds a workspace note matching a wiki-link title (case-insensitive). */
export function findLinkedNote(
  title: string,
  notes?: BearNoteRef[]
): { id: string; spaceId: string } | undefined {
  if (!notes?.length) return undefined;
  const target = normalizeTitle(title);
  if (!target) return undefined;
  for (const n of notes) {
    const t = normalizeTitle(n.title ?? '');
    if (t && t === target) return { id: n.id, spaceId: n.spaceId };
  }
  for (const n of notes) {
    const firstLine = normalizeTitle((n.body ?? '').split(/\r?\n/)[0] ?? '');
    if (firstLine && firstLine === target) return { id: n.id, spaceId: n.spaceId };
  }
  return undefined;
}

/**
 * Splits Bear card/message text into plain text and resolved wiki-link parts.
 * Raw `[[...]]` brackets are always stripped so they never appear in the UI.
 */
export function parseBearText(text: string, notes?: BearNoteRef[]): BearTextPart[] {
  if (!text) return [];
  if (!text.includes('[[')) return [{ type: 'text', value: text }];
  const parts: BearTextPart[] = [];
  let lastIndex = 0;
  WIKI_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKI_RE.exec(text)) !== null) {
    if (m.index > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, m.index) });
    }
    const cleanTitle = m[1].trim();
    if (cleanTitle) {
      parts.push({
        type: 'link',
        title: cleanTitle,
        target: findLinkedNote(cleanTitle, notes),
      });
    }
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return parts;
}

/** Plain display text with all `[[Title]]` brackets stripped. */
export function plainBearText(text: string): string {
  return stripWikiBrackets(text ?? '');
}
