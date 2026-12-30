import { TitleField } from './TitleField';
import { plainTitle } from '../utils/plainTitle';
import { spaceTasks } from '../utils/spaceItems';
import { DatePicker } from './DatePicker';
import { StudioSelect } from './StudioSelect';
import React, { useMemo, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, Ellipsis, FileText, Flag, ListChecks, PenTool, Plus, Repeat, Sparkles, StickyNote, Trash2 } from 'lucide-react';
import { designLinksForEntity } from '../design/model/workspaceLinks';
import { useWorkspace } from '../store/WorkspaceContext';
import type { ShowToast, TodoItem, TodoPriority } from '../types/workspace';
import { dayKey, dueMoment, groupTodos, nextMonday, whenLabel } from '../utils/dueDates';
import { askToRemind } from '../utils/reminders';
import { nextDay, repeatLabel } from '../utils/repeat';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { useSpotlight } from '../utils/useSpotlight';
import type { Spotlight } from '../utils/useSpotlight';

import { BearPrompt } from './BearMascot';
import { AskClaude } from './AskClaude';
import { ByClaude, TaskClaude } from './ClaudeParts';
import { spacePrompt } from '../utils/claudePrompt';
import { TaskDetails, TaskSource, TaskTiming } from './TaskOptions';
import { TaskGuessLine, useTaskText } from './TaskText';
import { pluralKey, useLanguage, useT } from '../i18n/translations';

interface TodosViewProps {
  spaceId: string;
  spotlight: Spotlight | null;
  onOpenNote: (noteId: string) => void;
  onOpenDesign?: (designId: string, nodeId: string | null) => void;
  /** To the part of Settings about Claude. */
  onOpenClaudeSettings?: () => void;
  onToast: ShowToast;
}

function DuePicker({ value, onChange }: { value: string; onChange: (due: string) => void }) {
  const tr = useT();
  const quick = [
    { label: tr('tasks.today'), day: dayKey() },
    { label: tr('tasks.tomorrow'), day: dayKey(new Date(), 1) },
    { label: tr('tasks.nextWeek'), day: nextMonday() },
  ].filter((q, i, all) => all.findIndex((other) => other.day === q.day) === i);
  const custom = value && !quick.some((q) => q.day === value);
  return (
    <div className="choice-row" role="group" aria-label={tr('tasks.dueDate')}>
      {quick.map((q) => (
        <button
          key={q.day}
          type="button"
          className="choice"
          aria-pressed={value === q.day}
          onClick={() => onChange(value === q.day ? '' : q.day)}
        >
          {q.label}
        </button>
      ))}
      <DatePicker value={value} onChange={onChange} custom={!!custom} />
    </div>
  );
}

export const TodosView: React.FC<TodosViewProps> = ({ spaceId, spotlight, onOpenNote, onOpenDesign, onOpenClaudeSettings, onToast }) => {
  const tr = useT();
  const [lang] = useLanguage();
  const { state, addTodo, updateTodo, deleteTodo } = useWorkspace();
  const line = useTaskText();
  const [important, setImportant] = useState(false);
  const [due, setDue] = useState('');
  const [everywhere, setEverywhere] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const titleBefore = useRef('');

  // Coming from search, make sure the task isn't hidden in the Done section.
  const [seen, setSeen] = useState<Spotlight | null>(null);
  if (spotlight && spotlight !== seen) {
    setSeen(spotlight);
    if (state.todos.find((t) => t.id === spotlight.id)?.done) setShowDone(true);
    if (spotlight.open) setEditingId(spotlight.id);
  }
  useSpotlight(spotlight);

  const todos = useMemo(
    () => (everywhere ? state.todos : spaceTasks(state, spaceId)),
    [state.todos, spaceId, everywhere]
  );
  /**
   * Where the task someone is typing in stands. When its day changes elsewhere, by Claude or on their phone, it would
   * jump to another list and take the field away under their fingers, so it only moves once they have left it.
   */
  const [held, setHeld] = useState<Pick<TodoItem, 'id' | 'dueDate' | 'dueTime' | 'done'> | null>(null);
  const groups = groupTodos(held ? todos.map((t) => (t.id === held.id ? { ...t, ...held } : t)) : todos);
  if (held) for (const list of Object.values(groups)) list.forEach((t, i) => { if (t.id === held.id) list[i] = todos.find((x) => x.id === t.id) ?? t; });
  const sections = [
    { id: 'late', label: tr('tasks.late'), items: groups.late },
    { id: 'today', label: tr('tasks.today'), items: groups.today },
    { id: 'soon', label: tr('tasks.comingUp'), items: groups.soon },
    { id: 'anytime', label: tr('tasks.anyTime'), items: groups.anytime },
  ].filter((s) => s.items.length);
  const openCount = todos.length - groups.done.length;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!line.text.trim()) return;
    const { title, dueDate, dueTime, repeat } = line.task;
    if (dueTime) askToRemind();
    // A day chosen with the buttons counts more than one in the words.
    addTodo(spaceId, title, important ? 'high' : 'medium', undefined, due || dueDate, { dueTime, repeat });
    line.clear();
    setDue('');
    setImportant(false);
  };

  /** Their own change of the day moves it at once. */
  const setTiming = (todo: TodoItem, change: Partial<TodoItem>) => {
    setHeld(null);
    updateTodo({ ...todo, ...change });
  };

  const toggle = (todo: TodoItem) => {
    setHeld(null);
    updateTodo({ ...todo, done: !todo.done });
    if (todo.done) return;
    onToast(todo.repeat
      ? tr('toast.doneRepeats', { when: whenLabel({ dueDate: nextDay(todo.repeat, todo.dueDate, dayKey()), dueTime: todo.dueTime }, lang) })
      : tr('toast.done'), () => updateTodo({ ...todo, done: false }));
  };

  const remove = (todo: TodoItem) => {
    setEditingId(null);
    onToast(tr('toast.taskDeleted'), deleteTodo(todo.id));
  };

  const clearDone = () => {
    const undos = groups.done.map((t) => deleteTodo(t.id));
    onToast(tr(pluralKey('toast.doneDeleted', undos.length), { count: undos.length }),
      () => undos.forEach((undo) => undo()));
  };

  const renderTask = (todo: TodoItem, late = false) => {
    const linkedThought = (state.thoughts ?? []).find((t) => t.id === todo.linkedNoteId);
    const linkedDesigns = designLinksForEntity(state.connections, todo.id, todo.spaceId);
    const editing = editingId === todo.id;
    return (
      <li key={todo.id} id={'item-' + todo.id} className={`todo-row ${todo.done ? 'is-done' : ''}`}
        onFocus={(e) => { if (held?.id !== todo.id && e.target.matches('textarea, input[type=text]')) setHeld({ id: todo.id, dueDate: todo.dueDate, dueTime: todo.dueTime, done: todo.done }); }}
        onBlur={(e) => { if (held && !e.currentTarget.contains(e.relatedTarget)) setHeld(null); }}>
        <button
          type="button"
          role="checkbox"
          aria-checked={todo.done}
          className={`todo-check ${todo.done ? 'is-checked' : ''}`}
          aria-label={plainTitle(todo.title) || tr('tasks.title')}
          onClick={() => toggle(todo)}
        >
          {todo.done && <Check size={14} strokeWidth={3} />}
        </button>

        <div className="todo-row__main">
          <TitleField
            grows
            className="todo-row__title"
            maxLength={240}
            aria-label={tr('aria.taskTitle')}
            value={todo.title}
            onFocus={() => { titleBefore.current = todo.title; }}
            onChange={(e) => updateTodo({ ...todo, title: e.target.value.replace(/\n/g, ' ') })}
            onBlur={() => { if (!todo.title.trim()) updateTodo({ ...todo, title: titleBefore.current }); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
          <div className="todo-row__meta">
            {todo.dueDate && (
              <button type="button" className={`due-pill ${late || (!todo.done && (dueMoment(todo) ?? Infinity) < Date.now()) ? 'is-late' : ''}`}
                aria-label={`${tr('tasks.dueDate')} ${whenLabel(todo, lang)}`}
                onClick={() => setEditingId(editing ? null : todo.id)}>
                <Calendar size={12} />
                <span>{whenLabel(todo, lang)}</span>
              </button>
            )}
            {todo.repeat && <span className="task-mark"><Repeat size={12} aria-hidden="true" />{repeatLabel(todo.repeat, lang)}</span>}
            {todo.subtasks && (
              <span className="task-mark">
                <ListChecks size={13} aria-hidden="true" />
                <span aria-hidden="true">{todo.subtasks.filter((s) => s.done).length}/{todo.subtasks.length}</span>
                <span className="sr-only">{tr('tasks.subtasksDone', { done: todo.subtasks.filter((s) => s.done).length, count: todo.subtasks.length })}</span>
              </span>
            )}
            {todo.note && <span className="task-mark" title={todo.note.slice(0, 200)}><StickyNote size={12} aria-hidden="true" /><span className="sr-only">{tr('tasks.hasNote')}</span></span>}
            {todo.claudeNotes ? <span className="task-mark" title={tr('claude.noteCount', { count: todo.claudeNotes })}><Sparkles size={12} aria-hidden="true" /><span className="sr-only">{tr('claude.noteCount', { count: todo.claudeNotes })}</span></span> : null}
            <ByClaude by={todo.byClaude} />
            {todo.priority === 'high' && <span className="priority-pill priority-pill--high">{tr('tasks.important')}</span>}
            {todo.priority === 'low' && <span className="priority-pill priority-pill--low">{tr('tasks.canWait')}</span>}
            {linkedThought && (
              <button type="button" className="linked-note-pill" onClick={() => onOpenNote(linkedThought.id)}>
                <FileText size={12} />
                <span>{thoughtHeadline(linkedThought)}</span>
              </button>
            )}
            {onOpenDesign && linkedDesigns.map((dl) => (
              <button
                key={dl.connectionId}
                type="button"
                className="linked-note-pill"
                onClick={() => onOpenDesign(dl.designId, dl.nodeId)}
              >
                <PenTool size={12} />
                <span>{dl.display}</span>
              </button>
            ))}
            {everywhere && (
              <span className="todo-space">{state.spaces.find((s) => s.id === todo.spaceId)?.name}</span>
            )}
          </div>
        </div>

        <button
          type="button"
          className="icon-btn"
          aria-label={`${tr('aria.optionsFor')} ${plainTitle(todo.title) || tr('tasks.title').toLowerCase()}`}
          title={tr('aria.options')}
          aria-expanded={editing}
          onClick={() => setEditingId(editing ? null : todo.id)}
        >
          <Ellipsis size={18} />
        </button>

        {editing && (
          <div className="todo-edit">
            <TaskSource source={todo.source} />
            <DuePicker
              value={todo.dueDate ?? ''}
              onChange={(day) => setTiming(todo, { dueDate: day || undefined, ...(day ? {} : { dueTime: undefined, repeat: undefined }) })}
            />
            <TaskTiming todo={todo} onChange={(change) => setTiming(todo, change)} />
            <div className="choice-row" role="group" aria-label={tr('tasks.important')}>
              {([['high', tr('tasks.important')], ['medium', tr('tasks.normal')], ['low', tr('tasks.canWait')]] as [TodoPriority, string][])
                .map(([id, label]) => (
                  <button key={id} type="button" className="choice" aria-pressed={todo.priority === id}
                    onClick={() => updateTodo({ ...todo, priority: id })}>
                    {label}
                  </button>
                ))}
            </div>
            <TaskDetails todo={todo} onChange={(change) => updateTodo({ ...todo, ...change })} />
            <TaskClaude todo={todo} onChange={(change) => updateTodo({ ...todo, ...change })} onToast={onToast} onOpenSettings={onOpenClaudeSettings} onOpenThought={onOpenNote} />
            <div className="todo-edit__last">
              <StudioSelect
                className="field-select"
                aria-label={tr('aria.linkedThought')}
                value={linkedThought?.id ?? ''}
                onChange={(next) => updateTodo({ ...todo, linkedNoteId: next || undefined })}
                options={[
                  { value: '', label: tr('tasks.noLinkedThought') },
                  ...(state.thoughts ?? [])
                    .filter(t => t.spaceId === todo.spaceId || t.id === linkedThought?.id)
                    .map(t => ({ value: t.id, label: thoughtHeadline(t) })),
                ]}
              />
              <button type="button" className="btn btn--ghost btn--danger btn--sm" onClick={() => remove(todo)}>
                <Trash2 size={15} />
                <span>{tr('common.delete')}</span>
              </button>
            </div>
          </div>
        )}
      </li>
    );
  };

  /** Claude only reaches spaces of one's own. */
  const ownSpace = state.spaces.find((s) => s.id === spaceId && !s.isShared);
  return (
    <section className="todos-layout" aria-label={tr('tasks.title')}>
      <div className="todos-container">
        <header className="todos-header">
          <div>
            <h2>{tr('tasks.title')}</h2>
            <p className="muted-hint">
              {openCount
                ? groups.late.length
                  ? tr('tasks.leftToDoLate', { count: openCount, late: groups.late.length })
                  : tr('tasks.leftToDo', { count: openCount })
                : tr('tasks.nothingLeft')}
            </p>
          </div>
          <div className="todos-header__side">
            {ownSpace && onOpenClaudeSettings && (
              <AskClaude choices={[{ label: 'claude.ask.space', prompt: (l) => spacePrompt(ownSpace, l) }]} onToast={onToast} onOpenSettings={onOpenClaudeSettings} />
            )}
            {state.spaces.length > 1 && (
              <div className="filter-tabs" role="group" aria-label={tr('aria.whichTasks')}>
                <button type="button" aria-pressed={!everywhere}
                  className={`filter-tab ${everywhere ? '' : 'is-active'}`} onClick={() => setEverywhere(false)}>
                  {tr('tasks.thisSpace')}
                </button>
                <button type="button" aria-pressed={everywhere}
                  className={`filter-tab ${everywhere ? 'is-active' : ''}`} onClick={() => setEverywhere(true)}>
                  {tr('tasks.allSpaces')}
                </button>
              </div>
            )}
          </div>
        </header>

        <form className="todo-composer" onSubmit={handleSubmit}>
          <div className="todo-composer__top">
            <input
              type="text"
              autoComplete="off"
              className="field-input todo-composer__input"
              placeholder={tr('tasks.placeholder')}
              maxLength={240}
              aria-label={tr('tasks.placeholder')}
              enterKeyHint="done"
              value={line.text}
              onChange={(e) => line.setText(e.target.value)}
            />
            <button type="submit" className="btn btn--primary" disabled={!line.text.trim()}>
              <Plus size={16} />
              <span>{tr('tasks.add')}</span>
            </button>
          </div>
          <TaskGuessLine guess={line.guess && due ? { ...line.guess, dueDate: due } : line.guess} onKeepWords={line.keepWords} />
          <div className="todo-composer__choices">
            <DuePicker value={due || line.guess?.dueDate || ''} onChange={setDue} />
            <button type="button" className="choice" aria-pressed={important} onClick={() => setImportant(!important)}>
              <Flag size={15} aria-hidden="true" /> {tr('tasks.important')}
            </button>
          </div>
        </form>

        {openCount === 0 && (
          <div className="empty-panel">
            <BearPrompt
              mood={groups.done.length ? 'happy' : 'calm'}
              size={42}
              line={groups.done.length ? tr('tasks.allDonePrompt') : tr('bear.emptyTasks')}
            />
          </div>
        )}

        {sections.map((section) => (
          <div key={section.id} className="todo-section">
            <h3 className={section.id === 'late' ? 'is-late' : ''}>
              {section.label} <span className="filter-count">{section.items.length}</span>
            </h3>
            <ul className="todo-list">{section.items.map((t) => renderTask(t, section.id === 'late'))}</ul>
          </div>
        ))}

        {groups.done.length > 0 && (
          <div className="todo-section">
            <div className="todo-done-head">
              <button type="button" className="checked-heading" aria-expanded={showDone}
                onClick={() => setShowDone(!showDone)}>
                <ChevronDown size={18} /> {tr('tasks.done')} <span className="filter-count">{groups.done.length}</span>
              </button>
              {showDone && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={clearDone}>{tr('tasks.deleteAllDone')}</button>
              )}
            </div>
            {showDone && <ul className="todo-list">{groups.done.map((t) => renderTask(t))}</ul>}
          </div>
        )}
      </div>
    </section>
  );
};
