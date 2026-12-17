import React, { useMemo, useState } from 'react';
import { Calendar, Check, FileText, Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { TodoPriority } from '../types/workspace';

interface TodosViewProps {
  spaceId: string;
  onOpenNote: (noteId: string) => void;
  onToast: (message: string) => void;
}

type FilterTab = 'all' | 'open' | 'done';

export const TodosView: React.FC<TodosViewProps> = ({ spaceId, onOpenNote, onToast }) => {
  const { state, addTodo, updateTodo, deleteTodo } = useWorkspace();
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TodoPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [linkedNoteId, setLinkedNoteId] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');

  const spaceNotes = useMemo(
    () => state.notes.filter((n) => n.spaceId === spaceId),
    [state.notes, spaceId]
  );

  const spaceTodos = useMemo(
    () => state.todos.filter((t) => t.spaceId === spaceId),
    [state.todos, spaceId]
  );

  const visibleTodos = useMemo(() => {
    return spaceTodos.filter((t) => {
      if (filter === 'open') return !t.done;
      if (filter === 'done') return t.done;
      return true;
    });
  }, [spaceTodos, filter]);

  const openCount = spaceTodos.filter((t) => !t.done).length;
  const doneCount = spaceTodos.filter((t) => t.done).length;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    addTodo(spaceId, title.trim(), priority, linkedNoteId || undefined, dueDate || undefined);
    setTitle('');
    setDueDate('');
    setLinkedNoteId('');
    onToast('Task added');
  };

  return (
    <section className="todos-layout" aria-label="To-do list">
      <div className="todos-container">
        <header className="todos-header">
          <div>
            <h2>Tasks &amp; checklist</h2>
            <p className="muted-hint">
              Every task here stays live with checklist cards on your canvas.
            </p>
          </div>
          <div className="todos-stats" aria-label="Task summary">
            <div className="stat-block">
              <span className="stat-block__num">{openCount}</span>
              <span className="stat-block__label">Open</span>
            </div>
            <div className="stat-block">
              <span className="stat-block__num">{doneCount}</span>
              <span className="stat-block__label">Done</span>
            </div>
          </div>
        </header>

        <form className="todo-composer" onSubmit={handleSubmit}>
          <div className="todo-composer__top">
            <input
              type="text"
              className="field-input todo-composer__input"
              placeholder="Add a task for work, design, or styling..."
              aria-label="New task title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button type="submit" className="btn btn--primary">
              <Plus size={16} />
              <span>Add task</span>
            </button>
          </div>
          <div className="todo-composer__meta">
            <select
              className="field-select"
              aria-label="Task priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TodoPriority)}
            >
              <option value="low">Low priority</option>
              <option value="medium">Medium priority</option>
              <option value="high">High priority</option>
            </select>
            <input
              type="date"
              className="field-input"
              aria-label="Due date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
            <select
              className="field-select"
              aria-label="Link task to note"
              value={linkedNoteId}
              onChange={(e) => setLinkedNoteId(e.target.value)}
            >
              <option value="">Link to note (optional)</option>
              {spaceNotes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title || 'Untitled note'}
                </option>
              ))}
            </select>
          </div>
        </form>

        <div className="filter-tabs" role="tablist" aria-label="Filter tasks">
          {(['all', 'open', 'done'] as FilterTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={filter === tab}
              className={`filter-tab ${filter === tab ? 'is-active' : ''}`}
              onClick={() => setFilter(tab)}
            >
              {tab === 'all' ? 'All tasks' : tab === 'open' ? 'Open' : 'Completed'}
            </button>
          ))}
        </div>

        {visibleTodos.length === 0 ? (
          <div className="empty-panel">
            <h3>Nothing here yet</h3>
            <p>Add your next action above and optionally attach a note or due date.</p>
          </div>
        ) : (
          <ul className="todo-list">
            {visibleTodos.map((todo) => {
              const linkedNote = todo.linkedNoteId
                ? state.notes.find((n) => n.id === todo.linkedNoteId)
                : undefined;

              return (
                <li key={todo.id} className={`todo-row ${todo.done ? 'is-done' : ''}`}>
                  <button
                    type="button"
                    className={`todo-check ${todo.done ? 'is-checked' : ''}`}
                    aria-label={todo.done ? 'Mark task incomplete' : 'Mark task complete'}
                    onClick={() => updateTodo({ ...todo, done: !todo.done })}
                  >
                    {todo.done && <Check size={14} strokeWidth={3} />}
                  </button>

                  <div className="todo-row__main">
                    <input
                      type="text"
                      className="todo-row__title"
                      aria-label="Task title"
                      value={todo.title}
                      onChange={(e) => updateTodo({ ...todo, title: e.target.value })}
                    />
                    <div className="todo-row__meta">
                      <span className={`priority-pill priority-pill--${todo.priority}`}>
                        {todo.priority}
                      </span>
                      {todo.dueDate && (
                        <span className="due-pill">
                          <Calendar size={12} />
                          <span>{todo.dueDate}</span>
                        </span>
                      )}
                      {linkedNote && (
                        <button
                          type="button"
                          className="linked-note-pill"
                          onClick={() => onOpenNote(linkedNote.id)}
                        >
                          <FileText size={12} />
                          <span>{linkedNote.title || 'Untitled note'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    aria-label="Delete task"
                    onClick={() => {
                      deleteTodo(todo.id);
                      onToast('Task removed');
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
};
