import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Edit3,
  Eye,
  LayoutGrid,
  Link2,
  ListChecks,
  Pin,
  Plus,
  Quote,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';

interface NotesViewProps {
  spaceId: string;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onOpenNote: (id: string) => void;
  onJumpToCommonplace: () => void;
  onJumpToCanvas: (cardId: string) => void;
  onJumpToTodos: () => void;
  onToast: (message: string) => void;
}

export const NotesView: React.FC<NotesViewProps> = ({
  spaceId,
  selectedNoteId,
  onSelectNote,
  onOpenNote,
  onJumpToCommonplace,
  onJumpToCanvas,
  onJumpToTodos,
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
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);
  const newNoteRef = React.useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [tagDraft, setTagDraft] = useState('');
  const [linkTargetId, setLinkTargetId] = useState('');
  const [checklistPreview, setChecklistPreview] = useState(false);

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

  React.useEffect(() => {
    if (activeNote && newNoteRef.current === activeNote.id) {
      noteTitleRef.current?.focus();
      noteTitleRef.current?.select();
      newNoteRef.current = null;
    }
    setTagDraft('');
    setLinkTargetId('');
    setChecklistPreview(false);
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
        .map((c) => ({ id: c.id, type: 'canvas_item' as const, label: `Board card: ${c.title}` })),
      ...state.todos
        .filter((t) => t.spaceId === spaceId)
        .map((t) => ({ id: t.id, type: 'todo' as const, label: `Task: ${t.title}` })),
      ...state.commonplace
        .filter((cp) => cp.spaceId === spaceId)
        .map((cp) => ({
          id: cp.id,
          type: 'commonplace' as const,
          label: `Commonplace: ${cp.sourceTitle}`,
        })),
    ];
  }, [state.notes, state.canvasItems, state.todos, state.commonplace, activeNote, spaceId]);

  const resolveEntityLabel = (id: string, type: string) => {
    if (type === 'note') return state.notes.find((n) => n.id === id)?.title || 'Deleted note';
    if (type === 'canvas_item') return state.canvasItems.find((c) => c.id === id)?.title || 'Board card';
    if (type === 'commonplace') return state.commonplace.find((cp) => cp.id === id)?.sourceTitle || 'Commonplace';
    return state.todos.find((t) => t.id === id)?.title || 'Task';
  };

  const handleCreateNote = () => {
    const created = addNote(spaceId, 'Untitled note');
    newNoteRef.current = created.id;
    setQuery('');
    onSelectNote(created.id);
    setChecklistPreview(false);
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote || !tagDraft.trim()) return;
    const clean = tagDraft.trim().toLowerCase().replace(/^#/, '');
    if (!activeNote.tags.includes(clean)) {
      updateNote({ ...activeNote, tags: [...activeNote.tags, clean] });
    }
    setTagDraft('');
  };

  const handleInsertSnippet = (snippet: string) => {
    if (!activeNote) return;
    const prefix = activeNote.body.endsWith('\n') || activeNote.body === '' ? '' : '\n';
    updateNote({ ...activeNote, body: `${activeNote.body}${prefix}${snippet}` });
    bodyRef.current?.focus();
    requestAnimationFrame(() => {
      const field = bodyRef.current;
      if (field) field.setSelectionRange(field.value.length, field.value.length);
    });
  };

  const handleToggleInlineCheckbox = (lineIdx: number) => {
    if (!activeNote) return;
    const lines = activeNote.body.split('\n');
    const line = lines[lineIdx];
    if (line.trimStart().startsWith('[ ]')) {
      lines[lineIdx] = line.replace('[ ]', '[x]');
    } else if (line.trimStart().startsWith('[x]') || line.trimStart().startsWith('[X]')) {
      lines[lineIdx] = line.replace(/\[[xX]\]/, '[ ]');
    }
    updateNote({ ...activeNote, body: lines.join('\n') });
  };

  const handlePinToCanvas = () => {
    if (!activeNote) return;
    if (pinnedOnCanvas) {
      onJumpToCanvas(pinnedOnCanvas.id);
    } else {
      const card = addCanvasItem({
        spaceId,
        kind: 'note_ref',
        x: 120 + Math.round(Math.random() * 140),
        y: 120 + Math.round(Math.random() * 120),
        width: 300,
        height: 188,
        tone: 'cobalt',
        title: activeNote.title || 'Untitled note',
        content: 'Double-click to open note editor',
        refNoteId: activeNote.id,
      });
      onToast('Pinned note onto the space canvas');
      onJumpToCanvas(card.id);
    }
  };

  const handleConnectItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote || !linkTargetId) return;
    const found = linkableEntities.find((item) => item.id === linkTargetId);
    if (!found) return;
    if (noteConnections.some((link) => link.fromId === found.id || link.toId === found.id)) {
      onToast('These items are already connected');
      return;
    }
    addConnection(spaceId, activeNote.id, 'note', found.id, found.type, 'connected');
    setLinkTargetId('');
    onToast('Connection added');
  };

  return (
    <section className={`notes-layout ${selectedNote ? 'has-selection' : ''}`} aria-label="Connected notes">
      <aside className="notes-list-pane">
        <h2>Notes</h2>
        <div className="pane-toolbar">
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder="Filter notes..."
              aria-label="Filter notes"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                onSelectNote(null);
              }}
            />
          </div>
          <button type="button" className="btn btn--primary" onClick={handleCreateNote}>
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
            <p>Start a note for ideas, styling checklists, or project plans.</p>
            <button type="button" className="btn btn--primary" onClick={handleCreateNote}>
              <Plus size={15} />
              <span>Create first note</span>
            </button>
          </div>
        ) : (
          <ul className="notes-list">
            {spaceNotes.map((note) => {
              const isCurrent = activeNote?.id === note.id;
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
                      {note.body.trim() ? note.body.slice(0, 88) : 'Empty note'}
                    </p>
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
            <h3>Select or create a note</h3>
            <p>Notes stay connected to your canvas cards, commonplace quotes, and to-do items.</p>
          </div>
        ) : (
          <>
            <header className="note-editor__bar">
              <button type="button" className="btn btn--ghost btn--sm notes-back" onClick={() => onSelectNote(null)}>
                <ArrowLeft size={16} /> Notes
              </button>
              <div className="note-editor__actions">
                <button
                  type="button"
                  className={`btn btn--secondary btn--sm ${activeNote.pinned ? 'is-active' : ''}`}
                  onClick={() => updateNote({ ...activeNote, pinned: !activeNote.pinned })}
                >
                  <Pin size={14} />
                  <span>{activeNote.pinned ? 'Pinned' : 'Pin'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  onClick={handlePinToCanvas}
                >
                  <LayoutGrid size={14} />
                  <span>{pinnedOnCanvas ? 'View on canvas' : 'Pin to canvas'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn--secondary btn--sm ${checklistPreview ? 'is-active' : ''}`}
                  onClick={() => setChecklistPreview((v) => !v)}
                >
                  {checklistPreview ? <Edit3 size={14} /> : <Eye size={14} />}
                  <span>{checklistPreview ? 'Edit text' : 'Checklist view'}</span>
                </button>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm btn--danger"
                onClick={() => {
                  if (!window.confirm(`Delete "${activeNote.title || 'Untitled note'}"? This cannot be undone.`)) return;
                  deleteNote(activeNote.id);
                  onSelectNote(null);
                  onToast('Note deleted');
                }}
              >
                <Trash2 size={14} />
                <span>Delete</span>
              </button>
            </header>

            <input
              type="text"
              ref={noteTitleRef}
              className="note-title-input"
              value={activeNote.title}
              aria-label="Note title"
              maxLength={200}
              placeholder="Give this note a title..."
              onChange={(e) => updateNote({ ...activeNote, title: e.target.value })}
            />

            <div className="note-tags-bar">
              <Tag size={14} />
              {activeNote.tags.map((tag) => (
                <span key={tag} className="tag-pill tag-pill--removable">
                  #{tag}
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() =>
                      updateNote({
                        ...activeNote,
                        tags: activeNote.tags.filter((t) => t !== tag),
                      })
                    }
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <form onSubmit={handleAddTag} className="tag-add-form">
                <input
                  type="text"
                  placeholder="Add tag..."
                  aria-label="Add tag"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                />
              </form>
            </div>

            {!checklistPreview && (
              <div className="note-format-bar" aria-label="Quick insert">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => handleInsertSnippet('[ ] ')}
                >
                  <ListChecks size={14} />
                  <span>Add checklist item</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => handleInsertSnippet('> ')}
                >
                  <Quote size={14} />
                  <span>Add quote line</span>
                </button>
              </div>
            )}

            {checklistPreview ? (
              <div className="note-interactive-view">
                {activeNote.body.split('\n').map((line, idx) => {
                  const trimmed = line.trimStart();
                  if (trimmed.startsWith('[ ] ') || trimmed.startsWith('[x] ') || trimmed.startsWith('[X] ')) {
                    const checked = !trimmed.startsWith('[ ] ');
                    const label = trimmed.slice(4);
                    return (
                      <label
                        key={`ln-${idx}`}
                        className={`note-check-line ${checked ? 'is-done' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleInlineCheckbox(idx)}
                        />
                        <span>{label}</span>
                      </label>
                    );
                  }
                  if (trimmed.startsWith('> ')) {
                    return (
                      <blockquote key={`ln-${idx}`} className="note-inline-quote">
                        {trimmed.slice(2)}
                      </blockquote>
                    );
                  }
                  if (!trimmed) return <div key={`ln-${idx}`} className="note-spacer" />;
                  return (
                    <p key={`ln-${idx}`} className="note-inline-para">
                      {line}
                    </p>
                  );
                })}
              </div>
            ) : (
              <textarea
                ref={bodyRef}
                className="note-body-input"
                value={activeNote.body}
                aria-label="Note content"
                maxLength={50000}
                placeholder="Write notes or use [ ] for interactive checklists..."
                onChange={(e) => updateNote({ ...activeNote, body: e.target.value })}
              />
            )}

            <footer className="note-connections-panel">
              <div className="note-connections-panel__head">
                <h4>Connected items</h4>
                <form className="quick-link-form" onSubmit={handleConnectItem}>
                  <select
                    aria-label="Choose item to connect"
                    value={linkTargetId}
                    onChange={(e) => setLinkTargetId(e.target.value)}
                  >
                    <option value="">Connect to note, card, or task...</option>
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
                    <span>Connect</span>
                  </button>
                </form>
              </div>

              <div className="connected-chips">
                {pinnedOnCanvas && (
                  <button type="button" className="connected-chip" onClick={() => onJumpToCanvas(pinnedOnCanvas.id)}>
                    <LayoutGrid size={13} />
                    <span>Pinned on canvas board</span>
                  </button>
                )}

                {linkedTodos.map((t) => (
                  <button key={t.id} type="button" className="connected-chip" onClick={onJumpToTodos}>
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
                        onClick={() => {
                          if (targetType === 'note') onOpenNote(targetId);
                          else if (targetType === 'commonplace') onJumpToCommonplace();
                          else if (targetType === 'canvas_item') onJumpToCanvas(targetId);
                          else onJumpToTodos();
                        }}
                      >
                        {resolveEntityLabel(targetId, targetType)}
                      </button>
                      <button
                        type="button"
                        aria-label="Unlink item"
                        onClick={() => deleteConnection(conn.id)}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  );
                })}

                {!pinnedOnCanvas && linkedTodos.length === 0 && noteConnections.length === 0 && (
                  <span className="muted-hint">
                    No connections yet — pin this note to the canvas or link a task above.
                  </span>
                )}
              </div>
            </footer>
          </>
        )}
      </div>
    </section>
  );
};
