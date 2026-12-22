import type { DesignNode, TextRun, TextRunLook, TextStyle } from './types.ts';
import { mergeOpenType } from './typography.ts';

/*
 * One text layer can hold several looks. The layer's own style applies everywhere; `runs` list
 * the stretches that differ, and only what differs. Runs are kept sorted, never overlap and
 * never touch when equal, so the same look always gives the same data.
 */

const KEYS = ['fontFamily', 'fontWeight', 'fontSize', 'italic', 'letterSpacing', 'decoration', 'openType', 'list', 'color'] as const satisfies readonly (keyof TextRunLook)[];

/** A style key belongs to runs unless it can only apply to a whole layer, like alignment. */
export const isRunKey = (key: string): key is keyof TextRunLook => (KEYS as readonly string[]).includes(key);

const alike = (a: unknown, b: unknown): boolean => a === b || (!!a && !!b && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
const same = (a: TextRunLook, b: TextRunLook): boolean => KEYS.every((k) => alike(a[k], b[k]));
const empty = (look: TextRunLook): boolean => KEYS.every((k) => look[k] === undefined);

function clean(look: TextRunLook): TextRunLook {
  return Object.fromEntries(KEYS.filter((k) => look[k] !== undefined).map((k) => [k, look[k]])) as TextRunLook;
}

function tidy(runs: TextRun[], length: number): TextRun[] | undefined {
  const out: TextRun[] = [];
  for (const r of runs) {
    const start = Math.max(0, r.start);
    const end = Math.min(length, r.end);
    if (start >= end || empty(r.look)) continue;
    const last = out[out.length - 1];
    if (last && last.end === start && same(last.look, r.look)) last.end = end;
    else out.push({ start, end, look: clean(r.look) });
  }
  return out.length ? out : undefined;
}

/** The whole text as pieces of one look each, in order. An empty text is one empty piece. */
export function piecesOf(n: Pick<DesignNode, 'text' | 'runs'>): { start: number; end: number; look: TextRunLook }[] {
  const length = n.text?.length ?? 0;
  const out: { start: number; end: number; look: TextRunLook }[] = [];
  let at = 0;
  for (const r of n.runs ?? []) {
    const start = Math.min(r.start, length);
    const end = Math.min(r.end, length);
    if (start < at || start >= end) continue;
    if (start > at) out.push({ start: at, end: start, look: {} });
    out.push({ start, end, look: r.look });
    at = end;
  }
  if (at < length || !out.length) out.push({ start: at, end: length, look: {} });
  return out;
}

/** Changes the look of a stretch of text. What ends up like the layer's own style isn't stored. */
export function styleRange(n: DesignNode, start: number, end: number, change: TextRunLook): TextRun[] | undefined {
  const out: TextRun[] = [];
  for (const p of piecesOf(n)) {
    for (const [a, b] of [[p.start, Math.min(p.end, start)], [Math.max(p.start, start), Math.min(p.end, end)], [Math.max(p.start, end), p.end]] as const) {
      if (a >= b) continue;
      const inside = a >= start && b <= end;
      // Letters keep the features they already had: a swash on one doesn't undo its small caps.
      const openType = inside && change.openType ? mergeOpenType(styleWith(n.textStyle!, p.look).openType, change.openType) : p.look.openType;
      const look = inside ? { ...p.look, ...change, ...(openType ? { openType } : {}) } : p.look;
      out.push({ start: a, end: b, look: inside ? againstStyle(n.textStyle!, look) : look });
    }
  }
  return tidy(out, n.text?.length ?? 0);
}

function againstStyle(style: TextStyle, look: TextRunLook): TextRunLook {
  return Object.fromEntries(Object.entries(look).filter(([k, v]) => k === 'color' || !alike(style[k as keyof TextStyle], v))) as TextRunLook;
}

/** Drops some settings from every run, for when they are set on the whole layer. */
export const withoutKeys = (n: Pick<DesignNode, 'text' | 'runs'>, keys: string[]): TextRun[] | undefined =>
  n.runs && tidy(n.runs.map((r) => ({ ...r, look: Object.fromEntries(Object.entries(r.look).filter(([k]) => !keys.includes(k))) as TextRunLook })), n.text?.length ?? 0);

/** The full style at one spot. */
export const styleWith = (style: TextStyle, look: TextRunLook): TextStyle => {
  const { color: _color, ...rest } = look;
  return { ...style, ...rest };
};

/** Every look used between two spots. For a caret: the look that typing there would get. */
export function looksIn(n: Pick<DesignNode, 'text' | 'runs'>, start: number, end: number): TextRunLook[] {
  const pieces = piecesOf(n);
  if (start === end) return [(pieces.find((p) => start > p.start && start <= p.end) ?? pieces[0]).look];
  return pieces.filter((p) => p.start < end && p.end > start).map((p) => p.look);
}

/**
 * Keeps runs on their words when the text changes. Only the part between the common beginning
 * and end moved; new letters take the look of what is before them. `caret` settles doubled
 * letters, where the text alone can't tell which one was typed.
 */
export function moveRuns(before: string, after: string, runs: TextRun[] | undefined, caret = after.length): TextRun[] | undefined {
  if (!runs || before === after) return runs;
  const most = Math.min(before.length, after.length);
  let tail = 0;
  while (tail < most && tail < after.length - caret && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  let head = 0;
  while (head < most - tail && before[head] === after[head]) head++;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const oldEnd = before.length - tail;
  const shift = after.length - before.length;
  const move = (at: number, isEnd: boolean): number => {
    if (at < head) return at;
    if (at > oldEnd) return at + shift;
    // Typing at a seam continues what comes before it; at the very start there is only what follows.
    if (at === oldEnd) return head === 0 && oldEnd === 0 && !isEnd ? 0 : at + shift;
    if (at === head) return at;
    return isEnd ? head : oldEnd + shift;
  };
  return tidy(runs.map((r) => ({ look: r.look, start: move(r.start, false), end: move(r.end, true) })), after.length);
}
