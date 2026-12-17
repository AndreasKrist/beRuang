import React, { useMemo, useState } from 'react';
import { CheckSquare, LayoutGrid, Link2, ListChecks, PanelLeftClose, PanelLeftOpen, Pin, Plus, Search, X } from 'lucide-react';
import { NoteEditor } from './NoteEditor';
import { notePreview } from '../utils/noteBlocks';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, ShowToast } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { useStoredFlag } from '../utils/useStoredFlag';
import { cardLabel, quoteLabel } from '../utils/workspaceText';

interface NotesViewProps {
  spaceId: string;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onOpenItem: (kind: EntityKind, id: string) => void;
  onToast: ShowToast;
}

export const NotesView: React.FC<NotesViewProps> = ({
  spaceId,
  selectedNoteId,
  onSelectNote,
  onOpenItem,
  onToast,
}) => {
  const {
    state,
    addNote,
    updateNote,
    deleteNote,
    addCanvasItem,
    addConnection,
    deleteConnection,
  } = useWorkspace();

  const noteTitleRef = React.useRef<HTMLInputElement>(null);
  const newNoteRef = React.useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [listHidden, setListHidden] = useStoredFlag('beruang:notes-list-hidden');
  const [linkTargetId, setLinkTargetId] = useState('');

  const spaceNotes = useMemo(() => {
    const filtered = state.notes
      .filter((n) => n.spaceId === spaceId)
      .filter((n) => {
        if (!query.trim()) return true;
        const q = query.toLowerCase();
        return (
          n.title.toLowerCase().includes(q) ||
          n.body.toLowerCase().includes(q) ||
          n.tags.some((t) => t.toLowerCase().includes(q))
        );
      });
    return filtered.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [state.notes, spaceId, query]);

  const selectedNote = state.notes.find((n) => n.spaceId === spaceId && n.id === selectedNoteId);
  const activeNote = selectedNote ?? spaceNotes[0];

  React.useLayoutEffect(() => {
    if (activeNote && newNoteRef.current === activeNote.id) {
      noteTitleRef.current?.focus();
      noteTitleRef.current?.select();
      newNoteRef.current = null;
    }
    setLinkTargetId('');
  }, [activeNote?.id]);

  const linkedTodos = useMemo(() => {
    if (!activeNote) return [];
    return state.todos.filter((t) => t.linkedNoteId === activeNote.id);
  }, [state.todos, activeNote]);

  const pinnedOnCanvas = activeNote && state.canvasItems.find(
    (card) => card.spaceId === spaceId && card.refNoteId === activeNote.id
  );

  const noteConnections = useMemo(() => {
    if (!activeNote) return [];
    return state.connections.filter(
      (c) => c.fromId === activeNote.id || c.toId === activeNote.id
    );
  }, [state.connections, activeNote]);

  const linkableEntities = useMemo(() => {
    if (!activeNote) return [];
    return [
      ...state.notes
        .filter((n) => n.id !== activeNote.id)
        .map((n) => ({ id: n.id, type: 'note' as const, label: `Note: ${n.title || 'Untitled'}` })),
      ...state.canvasItems
        .filter((c) => c.spaceId === spaceId)
        .map((c) => ({ id: c.id, type: 'canvas_item' as const, label: `Card: ${cardLabel(c)}` })),
      ...state.todos
        .filter((t) => t.spaceId === spaceId)
        .map((t) => ({ id: t.id, type: 'todo' as const, label: `Task: ${t.title}` })),
      ...state.commonplace
        .filter((cp) => cp.spaceId === spaceId)
        .map((cp) => ({
          id: cp.id,
          type: 'commonplace' as const,
          label: `Quote: ${quoteLabel(cp)}`,
        })),
    ];
  }, [state.notes, state.canvasItems, state.todos, state.commonplace, activeNote, spaceId]);

  const resolveEntityLabel = (id: string, type: string) => {
    if (type === 'note') {
      const note = state.notes.find((n) => n.id === id);
      return note ? note.title || 'Untitled note' : 'Deleted note';
    }
    if (type === 'canvas_item') {
      const card = state.canvasItems.find((c) => c.id === id);
      return card ? cardLabel(card) : 'Card';
    }
    if (type === 'commonplace') {
      const quote = state.commonplace.find((cp) => cp.id === id);
      return quote ? quoteLabel(quote) : 'Quote';
    }
    return state.todos.find((t) => t.id === id)?.title || 'Task';
  };

  const handleCreateNote = (checklist = false) => {
    const created = addNote(spaceId, '', checklist ? '[ ] ' : '');
    newNoteRef.current = created.id;
    setQuery('');
    onSelectNote(created.id);
  };

  const handlePinToCanvas = () => {
    if (!activeNote) return;
    if (pinnedOnCanvas) {
      onOpenItem('canvas_item', pinnedOnCanvas.id);
    } else {
      const card = addCanvasItem({
        spaceId,
        kind: 'note_ref',
        ...freeSpot(state.canvasItems.filter((c) => c.spaceId === spaceId), 300, 188),
        width: 300,
        height: 188,
        tone: 'cobalt',
        title: activeNote.title || notePreview(activeNote.body).text.slice(0, 80) || 'Untitled note',
        content: '',
        refNoteId: activeNote.id,
      });
      onToast('Note added to your canvas');
      onOpenItem('canvas_item', card.id);
    }
  };

  const handleConnectItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote || !linkTargetId) return;
    const found = linkableEntities.find((item) => item.id === linkTargetId);
    if (!found) return;
    if (noteConnections.some((link) => link.fromId === found.id || link.toId === found.id)) {
      onToast('These are already linked');
      return;
    }
    addConnection(spaceId, activeNote.id, 'note', found.id, found.type, 'linked');
    setLinkTargetId('');
    onToast('Linked');
  };

  return (
    <section className={`notes-layout ${selectedNote ? 'has-selection' : ''} ${listHidden && activeNote ? 'is-list-hidden' : ''}`} aria-label="Connected notes">
      <aside className="notes-list-pane">
        <div className="notes-list-heading">
          <h2>Notes</h2>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => handleCreateNote(true)}>
            <ListChecks size={17} /> New checklist
          </button>
          <button type="button" className="icon-btn list-fold" title="Hide notes list" aria-label="Hide notes list"
            onClick={() => setListHidden(true)}>
            <PanelLeftClose size={19} />
          </button>
        </div>
        <div className="pane-toolbar">
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search notes"
              aria-label="Search notes"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                onSelectNote(null);
              }}
            />
          </div>
          <button type="button" className="btn btn--primary" onClick={() => handleCreateNote()}>
            <Plus size={15} />
            <span>New</span>
          </button>
        </div>

        {spaceNotes.length === 0 && query.trim() ? (
          <div className="empty-panel">
            <h3>No matching notes</h3>
            <button type="button" className="btn btn--secondary" onClick={() => setQuery('')}>
              Clear search
            </button>
          </div>
        ) : spaceNotes.length === 0 ? (
          <div className="empty-panel">
            <h3>No notes yet</h3>
            <p>Write down an idea, a plan or a shopping list.</p>
            <button type="button" className="btn btn--primary" onClick={() => handleCreateNote()}>
              <Plus size={15} />
              <span>Create first note</span>
            </button>
          </div>
        ) : (
          <ul className="notes-list">
            {spaceNotes.map((note) => {
              const isCurrent = activeNote?.id === note.id;
              const preview = notePreview(note.body);
              return (
                <li key={note.id}>
                  <button
                    type="button"
                    className={`note-list-item ${isCurrent ? 'is-current' : ''}`}
                    onClick={() => onSelectNote(note.id)}
                  >
                    <div className="note-list-item__head">
                      <strong>{note.title || 'Untitled note'}</strong>
                      {note.pinned && <Pin size={13} className="pin-mark" aria-label="Pinned" />}
                    </div>
                    <p className="note-list-item__preview">
                      {preview.text.slice(0, 100) || (preview.total ? 'Checklist' : 'Empty note')}
                    </p>
                    {preview.total > 0 && (
                      <span className="note-progress">
                        <ListChecks size={15} /> {preview.done} of {preview.total} checked
                      </span>
                    )}
                    {note.tags.length > 0 && (
                      <div className="tag-strip">
                        {note.tags.slice(0, 3).map((tag) => (
                          <span key={tag} className="tag-pill">
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <div className="note-editor-pane" key={activeNote?.id}>
        {!activeNote ? (
          <div className="empty-panel empty-panel--center">
            <h3>Your note opens here</h3>
            <p>Pick a note from the list, or start a new one.</p>
          </div>
        ) : (
          <NoteEditor
            note={activeNote}
            onChange={(next) => {
              if (!selectedNote) onSelectNote(next.id);
              updateNote(next);
            }}
            titleRef={noteTitleRef}
            onToast={onToast}
            onBack={() => onSelectNote(null)}
            leading={listHidden && (
              <div className="note-editor__list-tools">
                <button type="button" title="Show notes list" aria-label="Show notes list" onClick={() => setListHidden(false)}>
                  <PanelLeftOpen size={20} />
                </button>
                <button type="button" title="New note" aria-label="New note" onClick={() => handleCreateNote()}>
                  <Plus size={21} />
                </button>
              </div>
            )}
            onCanvas={handlePinToCanvas}
            pinnedOnCanvas={!!pinnedOnCanvas}
            linkCount={linkedTodos.length + noteConnections.length + Number(!!pinnedOnCanvas)}
            onDelete={() => {
              const undo = deleteNote(activeNote.id);
              onSelectNote(null);
              onToast(`Deleted “${activeNote.title || 'Untitled note'}”`, undo);
            }}
          >
            <footer className="note-connections-panel">
              <div className="note-connections-panel__head">
                <form className="quick-link-form" onSubmit={handleConnectItem}>
                  <select
                    aria-label="Choose something to link"
                    value={linkTargetId}
                    onChange={(e) => setLinkTargetId(e.target.value)}
                  >
                    <option value="">Choose something to link…</option>
                    {linkableEntities.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="btn btn--secondary btn--sm"
                    disabled={!linkTargetId}
                  >
                    <Link2 size={14} />
                    <span>Link</span>
                  </button>
                </form>
              </div>

              <div className="connected-chips">
                {pinnedOnCanvas && (
                  <button type="button" className="connected-chip" onClick={() => onOpenItem('canvas_item', pinnedOnCanvas.id)}>
                    <LayoutGrid size={13} />
                    <span>On your canvas</span>
                  </button>
                )}

                {linkedTodos.map((t) => (
                  <button key={t.id} type="button" className="connected-chip" onClick={() => onOpenItem('todo', t.id)}>
                    <CheckSquare size={13} />
                    <span>{t.title}</span>
                  </button>
                ))}

                {noteConnections.map((conn) => {
                  const isFrom = conn.fromId === activeNote.id;
                  const targetId = isFrom ? conn.toId : conn.fromId;
                  const targetType = isFrom ? conn.toType : conn.fromType;
                  return (
                    <span key={conn.id} className="connected-chip">
                      <Link2 size={13} />
                      <button
                        type="button"
                        className="connected-chip__jump"
                        onClick={() => onOpenItem(targetType, targetId)}
                      >
                        {resolveEntityLabel(targetId, targetType)}
                      </button>
                      <button
                        type="button"
                        aria-label="Remove link"
                        onClick={() => onToast('Link removed', deleteConnection(conn.id))}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  );
                })}

                {!pinnedOnCanvas && linkedTodos.length === 0 && noteConnections.length === 0 && (
                  <span className="muted-hint">
                    Nothing linked yet. Link a task, a card or another note to find it from here.
                  </span>
                )}
              </div>
            </footer>
          </NoteEditor>
        )}
      </div>
    </section>
  );
};
