import React, { useState } from 'react';
import { ClipboardCopy, Copy, CornerDownRight, Play, RotateCcw, Settings, Sparkles, Trash2, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ByClaude as MadeBy, ShowToast, Thought, TodoItem } from '../types/workspace';
import { continuePrompt, taskPrompt } from '../utils/claudePrompt';
import type { ClaudeAbility } from '../utils/claudeMay';
import { copyText } from '../utils/clipboard';
import { friendlyError } from '../utils/friendlyError';
import { fitsInAddress, openClaude, savedClaudePlace } from '../utils/openClaude';
import { plainTitle } from '../utils/plainTitle';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { taskContext } from '../utils/taskContext';
import { MOST_NOTE } from '../utils/taskMerge';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { MarkdownText } from './MarkdownText';
import { StudioDialog } from './StudioDialog';

/* Claude next to a task: sending the task there, and what came back. How Claude reaches it: docs/claude-connector.md */

export interface ClaudeStatus {
  available: boolean;
  url: string;
  connections: { id: string; name: string; host: string; scopes: string[]; createdAt: number; lastUsedAt: number | null }[];
  may: Record<ClaudeAbility, boolean> | null;
}
const qStatus = makeFunctionReference<'query'>('mcpAuth:status');
export const useClaudeStatus = (sessionToken: string) => useResilientQuery<ClaudeStatus | null>(qStatus, 'mcpAuth:status', { sessionToken });

const qNotes = makeFunctionReference<'query'>('taskNotes:list');
const mSetDeleted = makeFunctionReference<'mutation'>('taskNotes:setDeleted');
type NoteKind = 'plan' | 'draft' | 'summary' | 'checklist' | 'progress' | 'prompt' | 'other';
interface ClaudeNote { id: string; kind: NoteKind; title: string; body: string; clientName: string; createdAt: number }
const noteKindKey = (kind: NoteKind): TranslationKey => `claude.kind.${kind}`;

export const shortTime = (at: number, lang: 'en' | 'id'): string =>
  new Date(at).toLocaleString(lang === 'id' ? 'id-ID' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface TaskProps { todo: TodoItem; onChange: (change: Partial<TodoItem>) => void; onToast: ShowToast }

/** Copies a prompt and opens Claude with it. */
export function useAskClaude(onToast: ShowToast): (prompt: string) => Promise<void> {
  const tr = useT();
  return async (prompt) => {
    const copied = await navigator.clipboard.writeText(prompt).then(() => true, () => false);
    const place = savedClaudePlace();
    if (!openClaude(place, prompt)) onToast(tr('claude.popupBlocked'), () => { openClaude(place, prompt); }, tr('claude.openClaude'));
    else onToast(tr(!copied ? 'claude.promptNotCopied' : fitsInAddress(prompt) ? 'claude.promptCopied' : 'claude.promptLong'));
  };
}

/** On a kept prompt: copying it is what it is for. */
export function PromptBar({ body, promptFor, onToast }: { body: string; promptFor: Thought['promptFor']; onToast: ShowToast }) {
  const tr = useT();
  const ask = useAskClaude(onToast);
  if (!body.trim()) return null;
  return (
    <div className="prompt-bar">
      <button type="button" className="btn btn--primary" onClick={() => void copyText(body, tr('claude.promptOnly'), onToast)}>
        <ClipboardCopy size={17} aria-hidden="true" /><span>{tr('claude.copyPrompt')}</span>
      </button>
      {(!promptFor || promptFor === 'claude') && (
        <button type="button" className="btn btn--secondary" onClick={() => void ask(body)}>
          <Sparkles size={16} aria-hidden="true" /><span>{tr('claude.openIn1')}</span>
        </button>
      )}
      {promptFor && <span className="muted-hint">{tr(`claude.for.${promptFor}`)}</span>}
    </div>
  );
}

/** Prompts that were kept for this task. */
function TaskPrompts({ todo, onToast, onOpen }: { todo: TodoItem; onToast: ShowToast; onOpen?: (thoughtId: string) => void }) {
  const tr = useT();
  const { state } = useWorkspace();
  const linked = new Set(state.connections.flatMap((c) => (c.fromId === todo.id ? [c.toId] : c.toId === todo.id ? [c.fromId] : [])));
  const prompts = (state.thoughts ?? []).filter((t) => linked.has(t.id) && t.tags.includes('prompt'));
  if (!prompts.length) return null;
  return (
    <section className="from-claude" aria-labelledby={`prompts-${todo.id}`}>
      <h4 id={`prompts-${todo.id}`}>{tr('claude.taskPrompts')}</h4>
      <ul className="claude-list">
        {prompts.map((p) => {
          const title = thoughtHeadline(p);
          return (
            <li key={p.id}>
              <span><strong>{title}</strong>{p.promptFor && <span className="muted-hint">{tr(`claude.for.${p.promptFor}`)}</span>}</span>
              <span className="claude-list__actions">
                {onOpen && <button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('common.open')}: ${title}`} onClick={() => onOpen(p.id)}><span>{tr('common.open')}</span></button>}
                <button type="button" className="btn btn--primary btn--sm" aria-label={`${tr('claude.copyPrompt')}: ${title}`} onClick={() => void copyText(p.body, tr('claude.promptOnly'), onToast)}>
                  <ClipboardCopy size={15} aria-hidden="true" /><span>{tr('claude.copyPrompt')}</span>
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Opens Claude with a prompt about this task: preparing it, or with `goesOn` continuing where the last chat stopped. */
function StartButton({ sessionToken, todo, goesOn, onToast, onOpenSettings }: Omit<TaskProps, 'onChange'> & { sessionToken: string; goesOn?: boolean; onOpenSettings: () => void }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { data } = useClaudeStatus(sessionToken);
  const [asking, setAsking] = useState(false);
  const ask = useAskClaude(onToast);
  if (!data?.available) return null;

  const start = async () => {
    if (!data.connections.length) { setAsking(true); return; }
    await ask((goesOn ? continuePrompt : taskPrompt)({ id: todo.id, title: plainTitle(todo.title) }, lang));
  };
  return (
    <>
      <button type="button" className={`btn ${goesOn ? 'btn--primary' : 'btn--secondary'} btn--sm`} onClick={() => void start()}>
        {goesOn ? <Play size={15} aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}<span>{tr(goesOn ? 'claude.goOn' : 'claude.start')}</span>
      </button>
      {asking && (
        <StudioDialog className="note-sheet" aria-labelledby="claude-first" onCancel={() => setAsking(false)}
          onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setAsking(false); }}>
          <div className="note-sheet-content">
            <header>
              <h3 id="claude-first">{tr('claude.firstTitle')}</h3>
              <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={() => setAsking(false)}><X size={20} /></button>
            </header>
            <p>{tr('claude.firstBody')}</p>
            <div className="confirm-actions">
              <button type="button" className="btn btn--secondary" onClick={() => setAsking(false)}>{tr('common.cancel')}</button>
              <button type="button" className="btn btn--primary" onClick={() => { setAsking(false); onOpenSettings(); }}>
                <Settings size={16} aria-hidden="true" /><span>{tr('claude.toSettings')}</span>
              </button>
            </div>
          </div>
        </StudioDialog>
      )}
    </>
  );
}

/** On what Claude made: when, and through which connection. */
export function ByClaude({ by }: { by: MadeBy | undefined }) {
  const tr = useT();
  const [lang] = useLanguage();
  if (!by) return null;
  const about = tr('claude.byTitle', { name: by.name, when: shortTime(by.at, lang) });
  return <span className="task-mark" title={about}><Sparkles size={12} aria-hidden="true" /><span aria-hidden="true">{tr('claude.by')}</span><span className="sr-only">{about}</span></span>;
}

interface Notes { notes: ClaudeNote[]; deleted: ClaudeNote[] }
const useNotes = (sessionToken: string | null, taskId: string) => useResilientQuery<Notes | null>(qNotes, 'taskNotes:list', sessionToken ? { sessionToken, taskId } : 'skip');

function FromClaude({ sessionToken, todo, onChange, onToast, found: { data, refetch } }: TaskProps & { sessionToken: string; found: ReturnType<typeof useNotes> }) {
  const tr = useT();
  const [lang] = useLanguage();
  const setDeleted = useResilientMutation(mSetDeleted, 'taskNotes:setDeleted');
  const [showDeleted, setShowDeleted] = useState(false);
  if (!data || (!data.notes.length && !data.deleted.length)) return null;

  const mark = async (note: ClaudeNote, deleted: boolean) => {
    try {
      await setDeleted({ sessionToken, id: note.id, deleted });
      await refetch();
      onToast(tr(deleted ? 'claude.noteDeleted' : 'claude.noteBack'), deleted ? () => void mark(note, false) : undefined);
    } catch (err) {
      onToast(friendlyError(err));
    }
  };
  const keep = (note: ClaudeNote) => {
    const before = todo.note;
    const whole = [before?.trimEnd(), note.body].filter(Boolean).join('\n\n');
    onChange({ note: whole.length > MOST_NOTE ? `${whole.slice(0, MOST_NOTE - 1).trimEnd()}…` : whole });
    onToast(tr(whole.length > MOST_NOTE ? 'claude.keptPart' : 'claude.kept'), () => onChange({ note: before }));
  };
  const about = (note: ClaudeNote) => note.title || tr(noteKindKey(note.kind));

  return (
    <section className="from-claude" aria-labelledby={`from-claude-${todo.id}`}>
      <h4 id={`from-claude-${todo.id}`}><Sparkles size={15} aria-hidden="true" />{tr('claude.from')}</h4>
      {data.notes.map((note) => (
        <article key={note.id} className="claude-note">
          <header>
            <span className="claude-note__kind">{tr(noteKindKey(note.kind))}</span>
            {note.title && <strong>{note.title}</strong>}
            <span className="muted-hint">{note.clientName} · <time dateTime={new Date(note.createdAt).toISOString()}>{shortTime(note.createdAt, lang)}</time></span>
          </header>
          {note.kind === 'prompt'
            // Long, and meant to be copied rather than read.
            ? <details className="claude-note__prompt"><summary>{tr('claude.showPrompt')}</summary><pre>{note.body}</pre></details>
            : <MarkdownText text={note.body} />}
          <div className="claude-note__actions">
            {note.kind === 'prompt' ? (
              <button type="button" className="btn btn--primary btn--sm" aria-label={`${tr('claude.copyPrompt')}: ${about(note)}`} onClick={() => void copyText(note.body, tr('claude.promptOnly'), onToast)}>
                <ClipboardCopy size={15} aria-hidden="true" /><span>{tr('claude.copyPrompt')}</span>
              </button>
            ) : (
              <button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('common.copy')}: ${about(note)}`} onClick={() => void copyText(note.body, tr('claude.copied'), onToast)}>
                <Copy size={14} /><span>{tr('common.copy')}</span>
              </button>
            )}
            <button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('claude.keep')}: ${about(note)}`} onClick={() => keep(note)}>
              <CornerDownRight size={14} /><span>{tr('claude.keep')}</span>
            </button>
            <button type="button" className="btn btn--ghost btn--danger btn--sm" aria-label={`${tr('common.delete')}: ${about(note)}`} onClick={() => void mark(note, true)}>
              <Trash2 size={14} /><span>{tr('common.delete')}</span>
            </button>
          </div>
        </article>
      ))}
      {data.deleted.length > 0 && (
        <>
          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={showDeleted} onClick={() => setShowDeleted(!showDeleted)}>
            {tr('claude.deleted', { count: data.deleted.length })}
          </button>
          {showDeleted && (
            <ul className="claude-deleted">
              {data.deleted.map((note) => (
                <li key={note.id}>
                  <span>{about(note)} <span className="muted-hint">{shortTime(note.createdAt, lang)}</span></span>
                  <button type="button" className="btn btn--ghost btn--sm" aria-label={`${tr('claude.restore')}: ${about(note)}`} onClick={() => void mark(note, false)}>
                    <RotateCcw size={14} /><span>{tr('claude.restore')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** Below the options of a task. Claude only reaches someone's own tasks, so a task in a friend's space can just be copied. */
export function TaskClaude({ todo, onChange, onToast, onOpenSettings, onOpenThought }: TaskProps & { onOpenSettings?: () => void; onOpenThought?: (id: string) => void }) {
  const tr = useT();
  const [lang] = useLanguage();
  const { state, syncMode, auth } = useWorkspace();
  const token = syncMode === 'convex' && !state.spaces.find((s) => s.id === todo.spaceId)?.isShared ? auth.sessionToken : null;
  const found = useNotes(token || null, todo.id);
  const goesOn = Boolean(found.data?.notes.some((n) => n.kind === 'progress'));
  return (
    <>
      {token && <FromClaude sessionToken={token} todo={todo} found={found} onChange={onChange} onToast={onToast} />}
      <TaskPrompts todo={todo} onToast={onToast} onOpen={onOpenThought} />
      <div className="task-claude">
        {token && onOpenSettings && goesOn && <StartButton sessionToken={token} todo={todo} goesOn onToast={onToast} onOpenSettings={onOpenSettings} />}
        {token && onOpenSettings && <StartButton sessionToken={token} todo={todo} onToast={onToast} onOpenSettings={onOpenSettings} />}
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copyText(taskContext(state, todo, lang), tr('claude.contextCopied'), onToast)}>
          <ClipboardCopy size={15} aria-hidden="true" /><span>{tr('claude.copyContext')}</span>
        </button>
      </div>
    </>
  );
}
