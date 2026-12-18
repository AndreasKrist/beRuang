import type { Connection, Thought, TodoItem } from '../types/workspace';
import { groupTodos } from './dueDates.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const TWO_WEEKS_MS = 14 * DAY_MS;
const RECENT_SURFACE_MS = 7 * DAY_MS;

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function hasRealWords(text?: string): boolean {
  if (!text) return false;
  // Strip empty checklist markers ([ ], [x]), blockquote prefixes (>), and punctuation-only stubs
  const cleaned = text
    .replace(/^\s*[-*•]?\s*\[[ xX]?\]\s*/gm, '')
    .replace(/^\s*>\s*/gm, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  return cleaned.length >= 3;
}

/**
 * Picks ONE old thought for the bear to resurface on Home.
 * Pure, deterministic per day (unless user taps "Another one"), zero AI.
 * - Only considers thoughts with real user words.
 * - Prefers thoughts > 2 weeks old not surfaced in the last 7 days.
 * - Weights older thoughts and unconnected thoughts higher.
 * - Falls back to > 1 day old for newer users, then any written thought.
 */
export function pickResurfacedThought(
  thoughts: Thought[],
  connections: Connection[],
  opts: {
    now?: number;
    dayKeyStr?: string;
    excludeIds?: string[];
  } = {}
): Thought | null {
  const now = opts.now ?? Date.now();
  const dayKeyStr = opts.dayKeyStr ?? new Date(now).toISOString().slice(0, 10);
  const excluded = new Set(opts.excludeIds ?? []);

  // Home stays strictly private: never resurface a friend's shared-space thoughts.
  const withWords = thoughts.filter(
    (t) => !t.isFromSharedSpace && !excluded.has(t.id) && (hasRealWords(t.body) || hasRealWords(t.title))
  );
  if (!withWords.length) return null;

  const connectedCounts = new Map<string, number>();
  for (const c of connections) {
    connectedCounts.set(c.fromId, (connectedCounts.get(c.fromId) ?? 0) + 1);
    connectedCounts.set(c.toId, (connectedCounts.get(c.toId) ?? 0) + 1);
  }

  const notRecentlySurfaced = (t: Thought) =>
    !t.lastSurfacedAt || now - t.lastSurfacedAt >= RECENT_SURFACE_MS;

  // Tier 1: older than 14 days and not surfaced recently
  let pool = withWords.filter((t) => now - t.createdAt >= TWO_WEEKS_MS && notRecentlySurfaced(t));
  // Tier 2: older than 14 days (even if surfaced earlier)
  if (!pool.length) {
    pool = withWords.filter((t) => now - t.createdAt >= TWO_WEEKS_MS);
  }
  // Tier 3: newer user — older than 1 day
  if (!pool.length) {
    pool = withWords.filter((t) => now - t.createdAt >= DAY_MS && notRecentlySurfaced(t));
  }
  if (!pool.length) {
    pool = withWords.filter((t) => now - t.createdAt >= DAY_MS);
  }
  // Tier 4: brand-new account — any written thought
  if (!pool.length) {
    pool = withWords;
  }

  // Score by age + unconnected bonus + stable daily jitter so "Another one" cycles naturally
  const scored = pool.map((t) => {
    const ageDays = Math.max(0, (now - t.createdAt) / DAY_MS);
    const links = connectedCounts.get(t.id) ?? 0;
    const unconnectedBonus = links === 0 ? 40 : Math.max(0, 15 - links * 5);
    const ageScore = Math.min(60, Math.log2(ageDays + 1) * 14);
    const jitter = (hashString(`${dayKeyStr}:${t.id}`) % 30);
    return { thought: t, score: ageScore + unconnectedBonus + jitter };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.thought ?? null;
}

/** Returns at most ONE saved link still waiting for the user's thought (never a pile or counter). */
export function pickWaitingThought(thoughts: Thought[]): Thought | null {
  const waiting = thoughts
    .filter((t) => !t.isFromSharedSpace && t.needsThought && !(t.body?.trim()))
    .sort((a, b) => b.createdAt - a.createdAt);
  return waiting[0] ?? null;
}

/** Returns today + overdue open tasks across ALL spaces (max 5). */
export function pickTodayTasks(todos: TodoItem[], now = new Date(), limit = 5): TodoItem[] {
  const groups = groupTodos(todos, now);
  return [...groups.late, ...groups.today].slice(0, limit);
}

/** Returns the latest 3 thoughts with real words, avoiding duplicating the resurfaced hero when possible. */
export function pickLatestThoughts(thoughts: Thought[], excludeId?: string, limit = 3): Thought[] {
  const sorted = [...thoughts]
    .filter((t) => !t.isFromSharedSpace && Boolean(t.body?.trim() || t.title?.trim() || t.passage?.trim()))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const withoutHero = excludeId ? sorted.filter((t) => t.id !== excludeId) : sorted;
  return (withoutHero.length >= limit ? withoutHero : sorted).slice(0, limit);
}
