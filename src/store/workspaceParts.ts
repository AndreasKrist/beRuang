import type { WorkspaceState } from '../types/workspace';

/*
 * How the workspace is divided into parts (`convex/workspaceRows.ts`). The app asks for each kind in stretches of time:
 * everything made up to a moment, from there to the next one, and so on. A save makes the server read one part again
 * instead of the whole account. The moments are kept on this device; without them one part holds everything.
 */

export const KINDS = ['thoughts', 'notes', 'todos', 'canvasItems', 'drawings', 'commonplace', 'connections'] as const;
export type Kind = (typeof KINDS)[number];

/** For each kind the moments where one part ends and the next begins, oldest first. */
export type Cuts = Partial<Record<Kind, number[]>>;

/** One answer of the server. `at` says when each row was made; it is empty when a row couldn't be read. */
export interface Part<R = unknown> { rows: R[]; at: number[]; skipped: number }
export interface Stretch { after?: number; upTo?: number }

/** About this many characters go into a part. Smaller ones make a save cheaper and opening the app busier. */
const PART_CHARS = 24_000;
/** A big account gets bigger parts rather than hundreds of them. */
const MOST_PARTS = 24;

export const stretches = (cuts: number[] = []): Stretch[] =>
  Array.from({ length: cuts.length + 1 }, (_, i) => ({ ...(i ? { after: cuts[i - 1] } : {}), ...(i < cuts.length ? { upTo: cuts[i] } : {}) }));

const sizes = new WeakMap<object, number[]>();
const sizesOf = (part: Part): number[] => {
  let known = sizes.get(part);
  if (!known) sizes.set(part, known = part.rows.map((row) => JSON.stringify(row).length));
  return known;
};
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

/** Better places to divide a kind, or null when the ones it has are fine. */
export function recut(parts: Part[], cuts: number[] = []): number[] | null {
  // A change on its way to the server, or a row that couldn't be read: wait for a complete answer.
  if (parts.some((p) => p.at.length !== p.rows.length)) return null;
  const each = parts.map((p) => sum(sizesOf(p)));
  const target = Math.max(PART_CHARS, sum(each) / MOST_PARTS);
  // Too big: a part that has grown and can be divided. Too many: most of what was here is gone.
  const tooBig = parts.some((p, i) => each[i] > target * 2 && new Set(p.at).size > 1);
  const tooMany = parts.length > 4 && parts.length > (sum(each) / target) * 3 + 1;
  if (!tooBig && !tooMany) return null;
  const rows = parts.flatMap((p) => p.at.map((at, i) => ({ at, size: sizesOf(p)[i] }))).sort((a, b) => a.at - b.at);
  const next: number[] = [];
  let filled = 0;
  for (let i = 0; i < rows.length - 1; i++) {
    filled += rows[i].size;
    if (filled + rows[i + 1].size <= target || rows[i].at === rows[i + 1].at) continue;
    next.push(rows[i].at);
    filled = 0;
  }
  return next.length === cuts.length && next.every((at, i) => at === cuts[i]) ? null : next;
}

const KEY = 'beruang_workspace_parts_v1';

export function readCuts(userId: string): Cuts {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { userId: string; cuts: Cuts } | null;
    if (kept?.userId !== userId) return {};
    // Whatever is stored, it must be a rising list of moments.
    return Object.fromEntries(KINDS.flatMap((kind) => {
      const list = kept.cuts[kind];
      return Array.isArray(list) && list.length <= 200 && list.every((at, i) => Number.isFinite(at) && (!i || at > list[i - 1])) ? [[kind, list]] : [];
    }));
  } catch {
    return {};
  }
}

export function writeCuts(userId: string, cuts: Cuts): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ userId, cuts }));
  } catch {
    // Without storage every visit starts with one part.
  }
}

const NEWEST_FIRST: Partial<Record<Kind, (row: { updatedAt: number; createdAt: number }) => number>> = {
  thoughts: (r) => -r.updatedAt,
  notes: (r) => -r.updatedAt,
  todos: (r) => -r.createdAt,
  commonplace: (r) => -r.createdAt,
  drawings: (r) => r.createdAt,
};

/** All rows of a kind in the order the app shows them. */
export function joinParts<K extends Kind>(kind: K, parts: Part[]): NonNullable<WorkspaceState[K]> {
  // A row that is in two parts for a moment, while a change is on its way, is still one row.
  const rows = [...new Map((parts.flatMap((p) => p.rows) as { id: string; updatedAt: number; createdAt: number }[]).map((r) => [r.id, r])).values()];
  const by = NEWEST_FIRST[kind];
  if (by) rows.sort((a, b) => by(a) - by(b));
  return rows as unknown as NonNullable<WorkspaceState[K]>;
}
