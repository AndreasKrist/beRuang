import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, RotateCcw, Undo2 } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast } from '../types/workspace';
import { dayKey } from '../utils/dueDates';
import { friendlyError } from '../utils/friendlyError';
import { plainTitle } from '../utils/plainTitle';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { cardLabel } from '../utils/workspaceText';
import { shortTime } from './ClaudeParts';

/* What Claude changed, said in one sentence, and the way back. The server writes it down: convex/claudeActions.ts */

const qNews = makeFunctionReference<'query'>('claudeActions:news');
const qRecent = makeFunctionReference<'query'>('claudeActions:recent');
const mUndo = makeFunctionReference<'mutation'>('claudeActions:undo');
const mPutBack = makeFunctionReference<'mutation'>('claudeActions:putBack');

interface Line {
  id: string; batchId: string | null; tool: string; title: string; count: number; targetKind: string; targetId: string; spaceId: string; fields: string[]; done: boolean | null;
  clientName: string; createdAt: number; undone: boolean; back: boolean; undoable?: boolean;
}
type Undoable = Pick<Line, 'id' | 'tool' | 'targetKind'>;
interface Undone { undone: { id: string }[]; kept: { id: string; spaceId: string; why: 'changed' | 'newer' | 'gone' }[] }
export type OpenItem = (kind: 'todo' | 'thought' | 'canvas_item', id: string, spaceId: string) => void;
interface Props { sessionToken: string; onOpenItem: OpenItem; onToast: ShowToast }
/** What goes when it is undone, and can be brought back. */
const MADE = ['create_tasks', 'create_thought', 'save_prompt', 'add_board_card'];

/** The item a change is about, as it is now. */
function useItems() {
  const tr = useT();
  const { state } = useWorkspace();
  return (line: Pick<Line, 'targetKind' | 'targetId'>): { id: string; spaceId: string; name: string } | null => {
    const find = <T extends { id: string; spaceId: string }>(list: T[] | undefined, name: (item: T) => string) => { const item = list?.find((x) => x.id === line.targetId); return item ? { id: item.id, spaceId: item.spaceId, name: name(item) || tr('common.untitled') } : null; };
    if (line.targetKind === 'thought') return find(state.thoughts, thoughtHeadline);
    if (line.targetKind === 'canvas_item') return find(state.canvasItems, (c) => cardLabel(c, tr('board.photoTitle'), tr('board.untitledCard')));
    return find(state.todos, (t) => plainTitle(t.title));
  };
}

const SUGGESTION = 'suggest_context_update';
/** Not in the lists of the app, so their being gone means nothing. */
const ELSEWHERE = ['context', 'day_plan'];
const FIELDS = ['title', 'dueDate', 'dueTime', 'repeat', 'priority', 'spaceId', 'note'] as const;

/** Like “Claude added 3 sub-tasks to “Monthly report””, in the language of the app. */
function useSentence(): (line: Line) => string {
  const tr = useT();
  const [lang] = useLanguage();
  const itemOf = useItems();
  return (line) => {
    const title = line.title || itemOf(line)?.name || tr('common.untitled');
    const said = (key: TranslationKey, more: Record<string, string | number> = {}) => tr(key, { name: line.clientName, title, count: line.count, ...more });
    switch (line.tool) {
      case 'create_tasks': return said(line.count > 1 ? 'claude.did.createMany' : 'claude.did.create');
      case 'add_subtasks': return said('claude.did.subtasks');
      case 'set_subtask_done': return said(line.done ? 'claude.did.ticked' : 'claude.did.unticked');
      case 'complete_task': return said(line.done ? 'claude.did.done' : 'claude.did.open');
      case 'create_thought': return said('claude.did.thought');
      case 'append_to_thought': return said('claude.did.append');
      case 'save_prompt': return said('claude.did.prompt');
      case 'add_board_card': return said('claude.did.card');
      case 'set_day_plan': return said('claude.did.plan', { title: new Date(`${line.targetId}T12:00`).toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'long' }) });
      case 'add_task_note': return said('claude.did.note');
      case SUGGESTION: return line.title ? said('claude.did.suggestSpace') : said('claude.did.suggestMe');
      default: return said('claude.did.update', { what: FIELDS.filter((f) => line.fields.includes(f)).map((f) => tr(`claude.what.${f}`)).join(', ') });
    }
  };
}

export function useUndo({ sessionToken, onOpenItem, onToast }: Props) {
  const tr = useT();
  const undo = useResilientMutation<Undone>(mUndo, 'claudeActions:undo');
  const putBack = useResilientMutation<number>(mPutBack, 'claudeActions:putBack');
  const trying = async (work: () => Promise<void>) => { try { await work(); } catch (err) { onToast(friendlyError(err)); } };
  const back = (line: Undoable) => trying(async () => { await putBack({ sessionToken, id: line.id }); onToast(tr('claude.isBack')); });
  const take = (line: Undoable) => trying(async () => {
    const { undone, kept } = await undo({ sessionToken, id: line.id, today: dayKey() });
    const changed = kept.filter((k) => k.why === 'changed');
    const open = () => onOpenItem(line.targetKind as Parameters<OpenItem>[0], changed[0].id, changed[0].spaceId);
    if (changed.length && undone.length) onToast(tr('claude.someChanged', { count: changed.length }), open, tr('common.open'));
    else if (changed.length) onToast(tr('claude.changedSince'), open, tr('common.open'));
    else if (!undone.length) onToast(tr(kept[0]?.why === 'newer' ? 'claude.changedAgain' : 'claude.goneSince'));
    else if (MADE.includes(line.tool)) onToast(line.tool === 'create_tasks' ? tr('claude.undoneGone', { count: undone.length }) : tr('claude.undoneOne'), () => void back(line), tr('claude.putBack'));
    else if (line.tool === 'set_day_plan') onToast(tr('claude.undone'), () => void back(line), tr('claude.putBack'));
    else onToast(tr('claude.undone'));
  });
  return { take, back };
}

/** A day back, because the clock of this device may be wrong. What was there before the tab opened isn't news. */
const DAY_MS = 86_400_000;

/** Suggestions from before the app was opened are mentioned once, not after every reload. */
function toldAlready(count: number): boolean {
  const KEY = 'beruang:claude-suggestions';
  try {
    if (Number(sessionStorage.getItem(KEY) ?? 0) >= count) return true;
    sessionStorage.setItem(KEY, String(count));
  } catch { /* Private browsing can disable storage. Then it is said again. */ }
  return false;
}

/** Says it while the app is open. Asks for five rows at most, and only once Claude was connected. */
export function ClaudeNews({ busy, onOpenSettings, ...props }: Props & { busy: () => boolean; onOpenSettings: () => void }) {
  const tr = useT();
  const [since] = useState(() => Date.now() - DAY_MS);
  const { data } = useResilientQuery<{ lines: Line[]; waiting: number } | null>(qNews, 'claudeActions:news', { sessionToken: props.sessionToken, since });
  const sentence = useSentence();
  const { take } = useUndo(props);
  const seen = useRef<Set<string> | null>(null);
  const waiting = useRef<number | undefined>(undefined);
  // The newest words and actions, for a message that had to wait.
  const now = useRef({ sentence, take, busy, onToast: props.onToast, onOpenSettings, tr });
  now.current = { sentence, take, busy, onToast: props.onToast, onOpenSettings, tr };
  useEffect(() => {
    if (!data) return;
    const key = (l: Line) => l.batchId ?? l.id;
    const first = !seen.current;
    const fresh = seen.current ? data.lines.find((l) => !seen.current!.has(key(l)) && !l.undone) : undefined;
    seen.current = new Set([...(seen.current ?? []), ...data.lines.map(key)]);
    const remind = first && data.waiting > 0 && !toldAlready(data.waiting);
    if (!fresh && !remind) return;
    window.clearTimeout(waiting.current);
    const say = () => {
      // Someone may just have deleted something and still want to press Undo.
      if (now.current.busy()) { waiting.current = window.setTimeout(say, 1500); return; }
      const { sentence: words, take: undo, onToast, onOpenSettings: look, tr: word } = now.current;
      if (!fresh) onToast(word('context.waitingCount', { count: data.waiting }), look, word('context.look'));
      else if (fresh.tool === SUGGESTION) onToast(words(fresh), look, word('context.look'));
      else onToast(words(fresh), () => void undo(fresh));
    };
    say();
  }, [data]);
  useEffect(() => () => window.clearTimeout(waiting.current), []);
  return null;
}

/** The last 50 changes. Asked for only when someone opens the list. */
export function ClaudeActivity(props: Props) {
  const tr = useT();
  const [lang] = useLanguage();
  const itemOf = useItems();
  const { data, refetch } = useResilientQuery<Line[] | null>(qRecent, 'claudeActions:recent', { sessionToken: props.sessionToken });
  const sentence = useSentence();
  const { take, back } = useUndo(props);
  const [busy, setBusy] = useState(false);
  if (!data) return <p className="muted-hint">{tr('common.loading')}</p>;
  if (!data.length) return <p className="muted-hint">{tr('claude.noActivity')}</p>;
  const run = async (work: Promise<void>) => { setBusy(true); await work; await refetch(); setBusy(false); };
  return (
    <ul className="claude-list">
      {data.map((line) => {
        const item = itemOf(line);
        const said = sentence(line);
        return (
          <li key={line.id}>
            <span>
              <strong>{said}</strong>
              <span className="muted-hint">{shortTime(line.createdAt, lang)}{line.undone ? ` · ${tr('claude.wasUndone')}` : !item && !ELSEWHERE.includes(line.targetKind) ? ` · ${tr('claude.taskGone')}` : ''}</span>
            </span>
            <span className="claude-list__actions">
              {item && (
                <button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('common.open')}: ${item.name}`} onClick={() => props.onOpenItem(line.targetKind as Parameters<OpenItem>[0], item.id, item.spaceId)}>
                  <ArrowRight size={14} aria-hidden="true" /><span>{tr('common.open')}</span>
                </button>
              )}
              {line.undoable && (
                <button type="button" className="btn btn--ghost btn--sm" disabled={busy} aria-label={`${tr('common.undo')}: ${said}`} onClick={() => void run(take(line))}>
                  <Undo2 size={14} aria-hidden="true" /><span>{tr('common.undo')}</span>
                </button>
              )}
              {line.back && (
                <button type="button" className="btn btn--ghost btn--sm" disabled={busy} aria-label={`${tr('claude.putBack')}: ${said}`} onClick={() => void run(back(line))}>
                  <RotateCcw size={14} aria-hidden="true" /><span>{tr('claude.putBack')}</span>
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
