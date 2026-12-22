import { t } from '../i18n/translations.ts';
import { plainTitle } from './plainTitle.ts';
import type { CommonplaceEntry, Connection, Note, Thought } from '../types/workspace';
import { notePreview } from './noteBlocks.ts';

export interface MigrationResult {
  thoughts: Thought[];
  newConnections: Connection[];
  stats: {
    notesIn: number;
    quotesIn: number;
    thoughtsOut: number;
  };
}

/**
 * Pure, idempotent conversion of legacy Notes + Quotes (Commonplace) into Thoughts.
 * Preserves original client IDs (`note-...` and `cp-...`) so task links, canvas cards,
 * and connections keep pointing to the exact right Thought without breaking.
 */
export function mergeLegacyToThoughts(
  notes: Note[],
  commonplace: CommonplaceEntry[],
  existingThoughts: Thought[] = [],
  existingConnections: Connection[] = []
): MigrationResult {
  const byId = new Map<string, Thought>();
  for (const t of existingThoughts) {
    byId.set(t.id, t);
  }

  let notesIn = 0;
  let quotesIn = 0;
  const newConnections: Connection[] = [];

  for (const n of notes) {
    if (byId.has(n.id)) continue;
    notesIn++;
    byId.set(n.id, {
      id: n.id,
      spaceId: n.spaceId,
      title: n.title || '',
      body: n.body || '',
      tags: Array.isArray(n.tags) ? n.tags : [],
      pinned: Boolean(n.pinned),
      legacyKind: 'note',
      createdAt: n.updatedAt || Date.now(),
      updatedAt: n.updatedAt || Date.now(),
    });
  }

  for (const cp of commonplace) {
    if (byId.has(cp.id)) continue;
    quotesIn++;
    const isPersonalThought = cp.kind === 'thought';
    const body = isPersonalThought
      ? [cp.content, cp.reflection].filter(Boolean).join('\n\n')
      : cp.reflection || '';
    const passage = isPersonalThought ? undefined : cp.content || undefined;

    byId.set(cp.id, {
      id: cp.id,
      spaceId: cp.spaceId,
      title: '',
      body,
      passage,
      sourceTitle: cp.sourceTitle || undefined,
      sourceAuthor: cp.sourceAuthor || undefined,
      sourceUrl: cp.sourceUrl || undefined,
      sourceMeta: cp.sourceMeta || undefined,
      tags: Array.isArray(cp.tags) ? cp.tags : [],
      pinned: false,
      legacyKind: 'commonplace',
      createdAt: cp.createdAt || Date.now(),
      updatedAt: cp.createdAt || Date.now(),
    });

    if (cp.linkedNoteId) {
      const alreadyLinked = existingConnections.some(
        (c) =>
          (c.fromId === cp.id && c.toId === cp.linkedNoteId) ||
          (c.fromId === cp.linkedNoteId && c.toId === cp.id)
      );
      if (!alreadyLinked) {
        newConnections.push({
          id: `conn-mig-${cp.id}`,
          spaceId: cp.spaceId,
          fromId: cp.id,
          fromType: 'thought',
          toId: cp.linkedNoteId,
          toType: 'thought',
          label: 'linked',
          createdAt: cp.createdAt || Date.now(),
        });
      }
    }
  }

  const thoughts = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    thoughts,
    newConnections,
    stats: {
      notesIn,
      quotesIn,
      thoughtsOut: thoughts.length,
    },
  };
}

const shortLine = (text: string): string => (text.length > 90 ? text.slice(0, 89).trimEnd() + '…' : text);

/** First visible line of a thought (title if given, otherwise first line of thought or passage), without markdown marks. */
export function thoughtHeadline(thought: Pick<Thought, 'title' | 'body' | 'passage' | 'sourceTitle'>): string {
  return (
    plainTitle(thought.title) ||
    shortLine(notePreview(thought.body || '').text.trim().split(/\r?\n/)[0].trim()) ||
    shortLine(plainTitle(thought.passage?.replace(/\s+/g, ' '))) ||
    plainTitle(thought.sourceTitle) ||
    t('thoughts.untitled')
  );
}

/** Whether `[[name]]` means this thought. The name may still have the markdown marks its title was written with. */
export function isThoughtNamed(thought: Pick<Thought, 'title' | 'body' | 'passage' | 'sourceTitle'>, name: string): boolean {
  const needle = name.trim().toLowerCase();
  const headline = thoughtHeadline(thought).toLowerCase();
  return thought.title?.trim().toLowerCase() === needle || headline === needle || headline === plainTitle(needle);
}

export function thoughtHasSource(t: Pick<Thought, 'sourceTitle' | 'sourceAuthor' | 'sourceUrl' | 'passage'>): boolean {
  return Boolean(
    t.sourceUrl?.trim() ||
    t.sourceTitle?.trim() ||
    t.sourceAuthor?.trim() ||
    t.passage?.trim()
  );
}

/** Normalize search tokens so "#groceries" and "groceries" match identically. */
export function normalizeSearchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, '').trim())
    .filter(Boolean);
}

export function thoughtMatchesQuery(thought: Thought, query: string): boolean {
  const tokens = normalizeSearchTokens(query);
  if (!tokens.length) return true;
  const hay = [
    thought.title ?? '',
    thought.body ?? '',
    thought.passage ?? '',
    thought.sourceTitle ?? '',
    thought.sourceAuthor ?? '',
    thought.sourceUrl ?? '',
    thought.sourceMeta ?? '',
    ...(thought.tags ?? []),
    ...(thought.followUps ?? []).map((f) => f.text),
  ]
    .join(' ')
    .toLowerCase();
  return tokens.every((tok) => hay.includes(tok));
}

/** Normalize a URL for duplicate share detection (canonicalizes YouTube/X/Instagram & strips tracking params). */
export function normalizeUrlForMatch(raw?: string): string {
  if (!raw?.trim()) return '';
  try {
    const url = new URL(raw.trim());
    const stripParams = ['igsh', 'igshid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'si', 'fbclid', 'ref', 's', 't', 'feature', 'pp'];
    stripParams.forEach((p) => url.searchParams.delete(p));
    let host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    let path = url.pathname.replace(/\/+$/, '');

    // Canonicalize all YouTube variants (youtu.be, watch, shorts, embed, live, music.youtube.com) to one ID
    if (host === 'youtu.be') {
      const id = path.split('/').filter(Boolean)[0];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return `youtube.com/watch?v=${id}`;
      }
    } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
        return `youtube.com/watch?v=${v}`;
      }
      const parts = path.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
        if (/^[a-zA-Z0-9_-]{6,20}$/.test(parts[1])) {
          return `youtube.com/watch?v=${parts[1]}`;
        }
      }
    }

    // Canonicalize twitter.com -> x.com
    if (host === 'twitter.com' || host === 'mobile.twitter.com') {
      host = 'x.com';
    }

    // Canonicalize Instagram /reels/CODE -> /reel/CODE
    if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
      host = 'instagram.com';
      path = path.replace(/^\/reels\//i, '/reel/');
    }

    const qs = url.searchParams.toString();
    return `${host}${path}${qs ? '?' + qs : ''}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}
