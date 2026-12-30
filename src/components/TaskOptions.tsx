import React, { useLayoutEffect, useRef } from 'react';
import { Check, ExternalLink, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '../i18n/translations';
import type { Subtask, TodoItem } from '../types/workspace';
import { dayKey } from '../utils/dueDates';
import { askToRemind } from '../utils/reminders';
import { cleanRepeat, dayPlus, repeatDays, repeatFrom, repeatLabel, weekdayName, weekdayOf } from '../utils/repeat';
import { safeHttpUrl } from '../utils/safeUrl';
import { AutoField } from './AutoField';
import { StudioSelect } from './StudioSelect';

type Change = (change: Partial<TodoItem>) => void;

/** The time of day and how often it comes back. Both need a day, so choosing one without a day picks the first that fits. */
export function TaskTiming({ todo, onChange }: { todo: TodoItem; onChange: Change }) {
  const tr = useT();
  const [lang] = useLanguage();
  const today = dayKey();
  const day = todo.dueDate ?? today;
  const days = todo.repeat ? repeatDays(todo.repeat) : [];
  const choices = ['daily', 'weekdays', days.length ? todo.repeat! : `weekly:${weekdayOf(day)}`, todo.repeat?.startsWith('monthly') ? todo.repeat : `monthly:${Number(day.slice(8))}`];
  const setRepeat = (repeat: string | null) => onChange({ repeat: repeat ?? undefined, dueDate: repeat ? repeatFrom(repeat, todo.dueDate && todo.dueDate > today ? todo.dueDate : today) : todo.dueDate });
  return (
    <>
      <div className="todo-edit__timing">
        <label className="todo-time">
          <span>{tr('tasks.time')}</span>
          <input
            type="time"
            className="field-input"
            value={todo.dueTime ?? ''}
            onChange={(e) => {
              const dueTime = e.target.value || undefined;
              if (dueTime) askToRemind();
              const now = new Date();
              const passed = dueTime && dueTime <= `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
              onChange({ dueTime, dueDate: todo.dueDate ?? (dueTime ? (passed ? dayPlus(today, 1) : today) : undefined) });
            }}
          />
        </label>
        {todo.dueTime && (
          <button type="button" className="icon-btn" aria-label={tr('tasks.clearTime')} title={tr('tasks.clearTime')} onClick={() => onChange({ dueTime: undefined })}><X size={16} /></button>
        )}
        <StudioSelect
          className="field-select"
          aria-label={tr('tasks.repeat')}
          value={todo.repeat ?? ''}
          onChange={(next) => setRepeat(next || null)}
          options={[{ value: '', label: tr('tasks.repeatNone') }, ...choices.map((value) => ({ value, label: repeatLabel(value, lang) }))]}
        />
      </div>
      {days.length > 0 && (
        <div className="choice-row" role="group" aria-label={tr('tasks.repeatOn')}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = days.includes(d);
            return (
              <button key={d} type="button" className="choice" aria-pressed={on} aria-label={weekdayName(d, lang)}
                // The last day stays: a week without days isn't a repeat.
                onClick={() => { if (!on || days.length > 1) setRepeat(cleanRepeat(`weekly:${(on ? days.filter((x) => x !== d) : [...days, d]).join(',')}`)); }}>
                {weekdayName(d, lang).slice(0, 3)}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Where the request came from, when Claude made the task from an email or a message. */
export function TaskSource({ source }: { source: TodoItem['source'] }) {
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

/** A short note and a checklist inside one task. */
export function TaskDetails({ todo, onChange }: { todo: TodoItem; onChange: Change }) {
  const tr = useT();
  const list = useRef<HTMLUListElement>(null);
  const subtasks = todo.subtasks ?? [];
  const set = (next: Subtask[]) => onChange({ subtasks: next.length ? next : undefined });
  /** The sub-task to type in next. Focused as soon as it is there: a moment later, fast typing would still end up in the old one. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const row = next.current === null ? -1 : subtasks.findIndex((s) => s.id === next.current);
    if (row < 0) return;
    next.current = null;
    list.current?.querySelectorAll<HTMLInputElement>('.subtask__title')[row]?.focus();
  });
  const addAfter = (index: number) => {
    if (subtasks.length >= MOST_SUBTASKS) return;
    const id = `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    next.current = id;
    set([...subtasks.slice(0, index + 1), { id, title: '', done: false }, ...subtasks.slice(index + 1)]);
  };
  const remove = (index: number, back = false) => {
    const rest = subtasks.filter((_, i) => i !== index);
    if (back) next.current = rest[Math.max(0, index - 1)]?.id ?? null;
    set(rest);
  };
  return (
    <>
      <AutoField
        addedTo
        className="field-input todo-note"
        maxLength={4000}
        aria-label={tr('tasks.note')}
        placeholder={tr('tasks.notePlaceholder')}
        value={todo.note ?? ''}
        onChange={(e) => onChange({ note: e.target.value || undefined })}
      />
      {subtasks.length > 0 && (
        <ul className="subtasks" ref={list} aria-label={tr('tasks.subtasks')}>
          {subtasks.map((s, i) => (
            <li key={s.id} className={s.done ? 'is-done' : ''}>
              <button type="button" role="checkbox" aria-checked={s.done} className={`todo-check ${s.done ? 'is-checked' : ''}`} aria-label={s.title || tr('tasks.subtask')}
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
                onChange={(e) => set(subtasks.map((x) => (x.id === s.id ? { ...x, title: e.target.value } : x)))}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') { e.preventDefault(); if (s.title.trim()) addAfter(i); }
                  else if (e.key === 'Backspace' && !s.title) { e.preventDefault(); remove(i, true); }
                }}
              />
              <button type="button" className="icon-btn" aria-label={tr('aria.removeNamed', { name: s.title || tr('tasks.subtask') })} onClick={() => remove(i)}><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn btn--ghost btn--sm subtask-add" disabled={subtasks.length >= MOST_SUBTASKS} onClick={() => addAfter(subtasks.length - 1)}>
        <Plus size={15} /><span>{tr('tasks.addSubtask')}</span>
      </button>
    </>
  );
}
