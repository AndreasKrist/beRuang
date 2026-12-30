import { useEffect, useMemo, useRef, useState } from 'react';
import type { OptimisticLocalStore } from 'convex/browser';
import { useQueries } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import type { WorkspaceState } from '../types/workspace';
import { joinParts, KINDS, readCuts, recut, stretches, writeCuts, type Cuts, type Kind, type Part } from './workspaceParts';

export type LiveWorkspace = WorkspaceState & { skippedCount?: number };
type Collection = keyof WorkspaceState;

const refs = Object.fromEntries(
  (['spaces', ...KINDS] as const).map((kind) => [kind, makeFunctionReference<'query'>(`workspaceRows:${kind}`)])
) as Record<Collection, ReturnType<typeof makeFunctionReference<'query'>>>;

const keysOf = (kind: Kind, cuts: Cuts) => stretches(cuts[kind]).map((s) => ({ key: `${kind}:${s.after ?? ''}:${s.upTo ?? ''}`, args: s }));

/**
 * The whole workspace, live, put together from its parts. `undefined` while something is still missing and `null` when
 * nobody is signed in. A collection keeps its identity while nothing in it changes.
 */
export function useWorkspaceRows(sessionToken: string | null, userId: string | undefined): LiveWorkspace | null | undefined {
  const [cuts, setCuts] = useState<{ userId?: string; now: Cuts; next?: Cuts }>({ now: {} });
  const own = useMemo(() => (userId && cuts.userId === userId ? cuts : { userId, now: userId ? readCuts(userId) : {} }), [cuts, userId]);

  const queries = useMemo(() => {
    if (!sessionToken || !userId) return {};
    const out: Record<string, { query: ReturnType<typeof makeFunctionReference<'query'>>; args: Record<string, string | number> }> = {
      spaces: { query: refs.spaces, args: { sessionToken } },
    };
    // The new parts are fetched next to the old ones, which stay on screen and up to date until all are here.
    for (const set of own.next ? [own.now, own.next] : [own.now])
      for (const kind of KINDS) for (const { key, args } of keysOf(kind, set)) out[key] = { query: refs[kind], args: { sessionToken, ...args } };
    return out;
  }, [sessionToken, userId, own]);
  const found = useQueries(queries) as Record<string, Part | null | undefined | Error>;

  const partsOf = (kind: Kind, set: Cuts) => keysOf(kind, set).map(({ key }) => found[key]);
  const ready = (set: Cuts) => KINDS.every((kind) => partsOf(kind, set).every((p) => p && !(p instanceof Error)));

  const kept = useRef(new Map<string, { parts: unknown[]; rows: unknown }>());
  const live = useMemo(() => {
    if (!('spaces' in queries)) return undefined;
    const answers = Object.values(found);
    if (answers.some((a) => a === null)) return null;
    const spaces = found.spaces;
    if (!spaces || spaces instanceof Error || !ready(own.now)) return undefined;
    let skipped = spaces.skipped;
    const keep = <T,>(name: string, parts: unknown[], make: () => T): T => {
      const last = kept.current.get(name);
      if (last && last.parts.length === parts.length && last.parts.every((p, i) => p === parts[i])) return last.rows as T;
      const rows = make();
      kept.current.set(name, { parts, rows });
      return rows;
    };
    const state = {
      spaces: keep('spaces', [spaces], () => (spaces.rows as WorkspaceState['spaces']).slice().sort((a, b) => a.createdAt - b.createdAt)),
    } as LiveWorkspace;
    for (const kind of KINDS) {
      const parts = partsOf(kind, own.now) as Part[];
      skipped += parts.reduce((n, p) => n + p.skipped, 0);
      Object.assign(state, { [kind]: keep(kind, parts, () => joinParts(kind, parts)) });
    }
    state.skippedCount = skipped;
    const last = kept.current.get('all')?.rows as LiveWorkspace | undefined;
    if (last && (Object.keys(state) as (keyof LiveWorkspace)[]).every((k) => last[k] === state[k])) return last;
    kept.current.set('all', { parts: [], rows: state });
    return state;
  }, [found, queries, own]);

  useEffect(() => {
    if (!live || !userId) return;
    if (own.next) {
      if (!ready(own.next)) return;
      writeCuts(userId, own.next);
      setCuts({ userId, now: own.next });
      return;
    }
    const next: Cuts = { ...own.now };
    let better = false;
    for (const kind of KINDS) {
      const cut = recut(partsOf(kind, own.now) as Part[], own.now[kind]);
      if (cut) { next[kind] = cut; better = true; }
    }
    if (better) setCuts({ userId, now: own.now, next });
  }, [live, found, own, userId]);

  return live;
}

/** Shows a change at once in the parts that are on this device, until the server has answered. */
export function putPending<K extends Collection>(collection: K, item: NonNullable<WorkspaceState[K]>[number]) {
  return (store: OptimisticLocalStore) => {
    const parts = store.getAllQueries(refs[collection]).filter((q) => q.value) as { args: Record<string, unknown>; value: Part<{ id: string }> }[];
    const holding = parts.filter((p) => p.value.rows.some((row) => row.id === item.id));
    const put = (p: (typeof parts)[number], rows: { id: string }[], at = p.value.at) => store.setQuery(refs[collection], p.args, { ...p.value, rows, at });
    if (holding.length) for (const p of holding) put(p, p.value.rows.map((row) => (row.id === item.id ? item : row)));
    // A new row belongs at the end of time.
    else for (const p of parts.filter((x) => x.args.upTo === undefined)) put(p, [...p.value.rows, item], []);
  };
}
