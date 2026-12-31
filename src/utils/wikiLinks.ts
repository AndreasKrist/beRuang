import type { Connection, EntityKind, Thought } from '../types/workspace';
import { thoughtHeadline } from './thoughtsMigration.ts';

export interface WikiTrigger {
  start: number;
  end: number;
  query: string;
}

/**
 * Detects an open `[[query` token right before the cursor in a textarea.
 * Returns null if no active wiki-link autocomplete is open.
 */
export function detectWikiTrigger(text: string, caret: number): WikiTrigger | null {
  const before = text.slice(0, caret);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx === -1) return null;
  const afterOpen = before.slice(openIdx + 2);
  // Stop if already closed or spans multiple lines
  if (afterOpen.includes(']]') || afterOpen.includes('\n')) return null;
  if (afterOpen.length > 80) return null;
  return {
    start: openIdx,
    end: caret,
    query: afterOpen,
  };
}

/**
 * Strips `[[...]]` wiki-link delimiters for clean display in lists, Map nodes, and backlink chips.
 */
export function stripWikiBrackets(text: string): string {
  if (!text || !text.includes('[[')) return text;
  return text.replace(/\[\[([^\[\]\r\n]+)\]\]/g, (_, inner: string) => inner.trim());
}

/**
 * Extracts all `[[Title]]` targets mentioned in a block of text (deduplicated, preserving order).
 */
export function extractWikiLinkTitles(text: string): string[] {
  if (!text || !text.includes('[[')) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const re = /\[\[([^\[\]\r\n]{1,120})\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const clean = m[1].trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Extracts inline `#tags` from free text (ignoring URL anchors and 6-digit hex colors with digits).
 */
export function extractInlineTags(text: string): string[] {
  if (!text || !text.includes('#')) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const re = /(?:^|[\s(])#([a-zA-Z\u00C0-\u024F][a-zA-Z0-9\u00C0-\u024F_-]{0,38})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const clean = m[1].toLowerCase().trim();
    if (!clean) continue;
    // Ignore 6-char hex color literals that contain digits (e.g. #ff5626, #faf7f0)
    if (/^[0-9a-f]{6}$/.test(clean) && /\d/.test(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Inserts a stable wiki-link token `[[Title]]` replacing the active trigger.
 */
export function replaceWikiTrigger(
  text: string,
  trigger: WikiTrigger,
  label: string
): { nextText: string; nextCaret: number } {
  const cleanLabel = stripWikiBrackets(label).replace(/[\[\]\r\n]+/g, ' ').trim() || 'Thought';
  const inserted = `[[${cleanLabel}]]`;
  const nextText = text.slice(0, trigger.start) + inserted + text.slice(trigger.end);
  return {
    nextText,
    nextCaret: trigger.start + inserted.length,
  };
}

export interface BacklinkItem {
  connectionId: string;
  otherId: string;
  otherType: EntityKind;
  label: string;
  reason?: string;
  spaceId: string;
}

/**
 * Collects all bidirectional links (outgoing + incoming) for a given thought ID,
 * deduplicated so "both sides show it" using one unified link record.
 */
export function resolveThoughtBacklinks(
  thoughtId: string,
  connections: Connection[],
  thoughts: Thought[]
): BacklinkItem[] {
  const byOther = new Map<string, BacklinkItem>();
  for (const c of connections) {
    if (c.fromId !== thoughtId && c.toId !== thoughtId) continue;
    const otherId = c.fromId === thoughtId ? c.toId : c.fromId;
    const otherType = c.fromId === thoughtId ? c.toType : c.fromType;
    if (otherId === thoughtId || byOther.has(otherId)) continue;

    if (otherType === 'thought' || otherType === 'note' || otherType === 'commonplace') {
      const target = thoughts.find((t) => t.id === otherId);
      if (!target) continue;
      byOther.set(otherId, {
        connectionId: c.id,
        otherId,
        otherType: 'thought',
        label: thoughtHeadline(target),
        reason: c.label,
        spaceId: target.spaceId,
      });
    }
  }
  return Array.from(byOther.values());
}

/** A title without the #tags that are shown next to it. One that is nothing but tags stays. */
export function withoutTags(title: string, tags: string[]): string {
  const left = title.replace(/(^|[\s(])#([a-zA-Z\u00C0-\u024F][a-zA-Z0-9\u00C0-\u024F_-]{0,38})/g, (all, before: string, tag: string) => (tags.includes(tag.toLowerCase()) ? before : all)).replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(left) ? left : title;
}
