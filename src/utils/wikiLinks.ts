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
 * Inserts a stable wiki-link token `[[Title]]` replacing the active trigger.
 */
export function replaceWikiTrigger(
  text: string,
  trigger: WikiTrigger,
  label: string
): { nextText: string; nextCaret: number } {
  const cleanLabel = label.replace(/[\[\]\r\n]+/g, ' ').trim() || 'Thought';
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
