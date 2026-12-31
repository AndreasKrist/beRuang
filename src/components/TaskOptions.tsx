import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy, ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast, Subtask, TodoItem } from '../types/workspace';
import { copyText } from '../utils/clipboard';
import { safeHttpUrl } from '../utils/safeUrl';
import { taskContext } from '../utils/taskContext';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import type { Timing } from '../utils/timing';
import { AutoField } from './AutoField';
import { TaskClaude } from './ClaudeParts';
import { StudioSelect } from './StudioSelect';
import { DayChips, PRIORITIES, RepeatChip, TimeChip } from './TaskChips';

type Change = (change: Partial<TodoItem>) => void;

/** Where the request came from, when Claude made the task from an email or a message. */
function TaskSource({ source }: { source: TodoItem['source'] }) {
  const tr = useT();
  if (!source) return null;
  const url = safeHttpUrl(source.url);
  const label = tr('claude.sourceFrom', { label: source.label });
  return (
    <p className="task-source">
      {url ? <a href={url} target="_blank" rel="noopener noreferrer" title={url}><span>{label}</span><ExternalLink size={13} aria-hidden="true" /></a> : label}
    </p>
  );
}

const MOST_SUBTASKS = 50;
const newId = () => `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** The checklist inside a task. A row without words is only a place to type: it isn't counted and isn't saved. */
function Subtasks({ todo, onChange }: { todo: TodoItem; onChange: Change }) {
  const tr = useT();
  const list = useRef<HTMLUListElement>(null);
  const subtasks = todo.subtasks ?? [];
  const set = (next: Subtask[]) => onChange({ subtasks: next.length ? next : undefined });
  /** The empty row, and which place it has. */
  const [blank, setBlank] = useState<{ id: string; at: number; done?: boolean } | null>(null);
  const at = blank ? Math.min(blank.at, subtasks.length) : 0;
  const rows: Subtask[] = blank ? [...subtasks.slice(0, at), { id: blank.id, title: '', done: Boolean(blank.done) }, ...subtasks.slice(at)] : subtasks;
  /** The row to type in next. Focused as soon as it is there: a moment later, fast typing would still end up in the old one. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = next.current === null ? -1 : rows.findIndex((s) => s.id === next.current);
    if (row < 0) return;
    next.current = null;
    list.current?.querySelectorAll<HTMLInputElement>('.subtask__title')[row]?.focus();
  });
  const add = (place: number) => {
    if (subtasks.length >= MOST_SUBTASKS) return;
    const id = blank && blank.at === place ? blank.id : newId();
    next.current = id;
    setBlank({ id, at: place });
  };
  const type = (s: Subtask, title: string) => {
    if (s.id === blank?.id) {
      if (!title.trim()) return;
      // From here on it is a real one, in the same field.
      set([...subtasks.slice(0, at), { ...s, title }, ...subtasks.slice(at)]);
      setBlank(null);
    } else if (title.trim()) set(subtasks.map((x) => (x.id === s.id ? { ...x, title } : x)));
    else {
      setBlank({ id: s.id, at: subtasks.findIndex((x) => x.id === s.id), done: s.done });
      set(subtasks.filter((x) => x.id !== s.id));
    }
  };
  const drop = (s: Subtask, row: number, back = false) => {
    if (back) next.current = rows[row - 1]?.id ?? rows[row + 1]?.id ?? null;
    if (s.id === blank?.id) setBlank(null);
    else set(subtasks.filter((x) => x.id !== s.id));
  };
  return (
    <div className="task-field">
      {rows.length > 0 && (
        <>
          <span className="task-field__name" aria-hidden="true">{tr('tasks.subtasks')}</span>
          <ul className="subtasks" ref={list} aria-label={tr('tasks.subtasks')}>
            {rows.map((s, i) => (
              <li key={s.id} className={s.done ? 'is-done' : ''}>
                <button type="button" role="checkbox" aria-checked={s.done} disabled={s.id === blank?.id} className={`todo-check ${s.done ? 'is-checked' : ''}`} aria-label={s.title || tr('tasks.subtask')}
                  onClick={() => set(subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)))}>
                  {s.done && <Check size={13} strokeWidth={3} />}
                </button>
                <input
                  type="text"
                  autoComplete="off"
                  className="subtask__title"
                  maxLength={240}
                  aria-label={tr('tasks.subtask')}
                  placeholder={tr('tasks.subtask')}
                  value={s.title}
                  onChange={(e) => type(s, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (s.title.trim()) add(subtasks.findIndex((x) => x.id === s.id) + 1);
                      else drop(s, i, true);
                    } else if (e.key === 'Backspace' && !s.title) { e.preventDefault(); drop(s, i, true); }
                  }}
                />
                <button type="button" className="icon-btn" aria-label={tr('aria.removeNamed', { name: s.title || tr('tasks.subtask') })} title={tr('common.delete')} onClick={() => drop(s, i)}><X size={15} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className="btn btn--ghost btn--sm subtask-add" disabled={subtasks.length >= MOST_SUBTASKS} onClick={() => add(subtasks.length)}>
        <Plus size={15} /><span>{tr('tasks.addSubtask')}</span>
      </button>
    </div>
  );
}

interface PanelProps {
  todo: TodoItem;
  onChange: Change;
  onTiming: (timing: Timing) => void;
  onDelete: () => void;
  onToast: ShowToast;
  onOpenThought: (id: string) => void;
  onOpenSettings?: () => void;
}

/** Everything about one task below its title, from what changes most to what changes least. */
export function TaskPanel({ todo, onChange, onTiming, onDelete, onToast, onOpenThought, onOpenSettings }: PanelProps) {
  const tr = useT();
  const [lang] = useLanguage();
  const { state } = useWorkspace();
  const linked = (state.thoughts ?? []).find((t) => t.id === todo.linkedNoteId);
  const [followed, setFollowed] = useState(false);
  const timing: Timing = { dueDate: todo.dueDate, dueTime: todo.dueTime, repeat: todo.repeat, followed };
  const setTiming = ({ followed: next, ...rest }: Timing) => { setFollowed(Boolean(next)); onTiming(rest); };
  return (
    <>
      <TaskSource source={todo.source} />
      <div className="task-field">
        <span className="task-field__name" aria-hidden="true">{tr('tasks.dateTime')}</span>
        <div className="chip-group"><DayChips timing={timing} onChange={setTiming} /><TimeChip timing={timing} onChange={setTiming} /></div>
      </div>
      <div className="task-field">
        <span className="task-field__name" aria-hidden="true">{tr('tasks.repeat')}</span>
        <div className="chip-group"><RepeatChip timing={timing} onChange={setTiming} none={tr('tasks.repeatNone')} /></div>
      </div>
      <div className="task-field">
        <span className="task-field__name" aria-hidden="true">{tr('tasks.priority')}</span>
        <div className="choice-row" role="group" aria-label={tr('tasks.priority')}>
          {PRIORITIES.map(([id, key]) => (
            <button key={id} type="button" className="choice" aria-pressed={todo.priority === id} onClick={() => onChange({ priority: id })}>{tr(key)}</button>
          ))}
        </div>
      </div>
      <div className="task-field">
        <span className="task-field__name" aria-hidden="true">{tr('tasks.note')}</span>
        <AutoField addedTo className="field-input todo-note" maxLength={4000} aria-label={tr('tasks.note')} placeholder={tr('tasks.notePlaceholder')}
          value={todo.note ?? ''} onChange={(e) => onChange({ note: e.target.value || undefined })} />
      </div>
      <Subtasks todo={todo} onChange={onChange} />
      <div className="task-field">
        <span className="task-field__name" aria-hidden="true">{tr('aria.linkedThought')}</span>
        <StudioSelect
          className="field-select"
          aria-label={tr('aria.linkedThought')}
          value={linked?.id ?? ''}
          onChange={(next) => onChange({ linkedNoteId: next || undefined })}
          options={[
            { value: '', label: tr('tasks.noLinkedThought') },
            ...(state.thoughts ?? []).filter((t) => t.spaceId === todo.spaceId || t.id === linked?.id).map((t) => ({ value: t.id, label: thoughtHeadline(t) })),
          ]}
        />
      </div>
      <TaskClaude todo={todo} onChange={onChange} onToast={onToast} onOpenSettings={onOpenSettings} onOpenThought={onOpenThought} />
      <div className="todo-edit__last">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copyText(taskContext(state, todo, lang), tr('claude.contextCopied'), onToast)}>
          <ClipboardCopy size={15} aria-hidden="true" /><span>{tr('claude.copyContext')}</span>
        </button>
        <button type="button" className="btn btn--ghost btn--danger btn--sm" onClick={onDelete}>
          <Trash2 size={15} aria-hidden="true" /><span>{tr('common.delete')}</span>
        </button>
      </div>
    </>
  );
}
