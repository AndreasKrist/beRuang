import { StudioSelect } from './StudioSelect';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  FileText,
  LayoutGrid,
  Lightbulb,
  Pencil,
  Plus,
  Quote,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { readUrl, safeHttpUrl } from '../utils/safeUrl';
import type { CardTone, CommonplaceEntry, CommonplaceKind, ShowToast } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { useSpotlight } from '../utils/useSpotlight';
import type { Spotlight } from '../utils/useSpotlight';
import { quoteLabel } from '../utils/workspaceText';

interface CommonplaceViewProps {
  spaceId: string;
  onOpenNote: (noteId: string) => void;
  onJumpToCanvas: (cardId: string) => void;
  onToast: ShowToast;
  spotlight: Spotlight | null;
}

const KINDS: { id: CommonplaceKind; label: string }[] = [
  { id: 'quote', label: 'Quote' },
  { id: 'thought', label: 'Thought' },
  { id: 'excerpt', label: 'Passage' },
  { id: 'reference', label: 'Reference' },
];

const TONES: { id: CardTone; label: string }[] = [
  { id: 'marigold', label: 'Yellow' },
  { id: 'cobalt', label: 'Blue' },
  { id: 'vermilion', label: 'Orange' },
  { id: 'mint', label: 'Green' },
  { id: 'orchid', label: 'Pink' },
  { id: 'paper', label: 'White' },
];

const BLANK = {
  kind: 'quote' as CommonplaceKind, content: '', reflection: '', sourceTitle: '', sourceAuthor: '',
  sourceMeta: '', sourceUrl: '', tags: '', tone: 'marigold' as CardTone, linkedNoteId: '',
};

export const CommonplaceView: React.FC<CommonplaceViewProps> = ({
  spaceId,
  onOpenNote,
  onJumpToCanvas,
  onToast,
  spotlight,
}) => {
  const { state, addCommonplace, updateCommonplace, deleteCommonplace, addCanvasItem } = useWorkspace();

  const [filterKind, setFilterKind] = useState<'all' | CommonplaceKind>('all');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(BLANK);
  /** The quote being changed, 'new' for a fresh one, or null when the form is closed. */
  const [editing, setEditing] = useState<CommonplaceEntry | 'new' | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useSpotlight(spotlight);

  const set = <K extends keyof typeof BLANK>(key: K, value: (typeof BLANK)[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  useEffect(() => {
    if (!editing) return;
    form.current?.scrollIntoView({ block: 'nearest' });
    form.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [editing]);

  const startEdit = (entry: CommonplaceEntry) => {
    setDraft({
      kind: entry.kind, content: entry.content, reflection: entry.reflection ?? '',
      sourceTitle: entry.sourceTitle, sourceAuthor: entry.sourceAuthor ?? '',
      sourceMeta: entry.sourceMeta ?? '', sourceUrl: entry.sourceUrl ?? '',
      tags: entry.tags.join(', '), tone: entry.tone, linkedNoteId: entry.linkedNoteId ?? '',
    });
    setEditing(entry);
  };

  const close = () => {
    setDraft(BLANK);
    setEditing(null);
  };

  const spaceNotes = useMemo(
    () => state.notes.filter((n) => n.spaceId === spaceId),
    [state.notes, spaceId]
  );

  const entries = useMemo(() => {
    return state.commonplace
      .filter((e) => e.spaceId === spaceId)
      .filter((e) => (filterKind === 'all' ? true : e.kind === filterKind))
      .filter((e) => {
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        const hay = `${e.content} ${e.reflection ?? ''} ${e.sourceTitle} ${e.sourceAuthor ?? ''} ${e.sourceMeta ?? ''} ${e.tags.join(' ')}`.toLowerCase();
        return hay.includes(q);
      });
  }, [state.commonplace, spaceId, filterKind, search]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.content.trim()) return;
    const sourceUrl = readUrl(draft.sourceUrl);
    if (draft.sourceUrl.trim() && !sourceUrl) {
      onToast('That link doesn’t look like a web address');
      return;
    }
    const tags = draft.tags.split(',').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean);
    const entry = {
      spaceId,
      kind: draft.kind,
      content: draft.content.trim(),
      reflection: draft.reflection.trim() || undefined,
      sourceTitle: draft.sourceTitle.trim(),
      sourceAuthor: draft.sourceAuthor.trim() || undefined,
      sourceMeta: draft.sourceMeta.trim() || undefined,
      sourceUrl,
      tags: Array.from(new Set(tags)),
      tone: draft.tone,
      linkedNoteId: draft.linkedNoteId || undefined,
    };
    if (editing && editing !== 'new') {
      updateCommonplace({ ...editing, ...entry });
    } else {
      addCommonplace(entry);
      setFilterKind('all');
      setSearch('');
    }
    close();
    onToast('Saved');
  };

  const handlePinToCanvas = (entry: CommonplaceEntry) => {
    const card = addCanvasItem({
      spaceId,
      kind: 'sticky',
      ...freeSpot(state.canvasItems.filter((c) => c.spaceId === spaceId), 300, 205),
      width: 300,
      height: 205,
      tone: entry.tone,
      title: [entry.sourceTitle, entry.sourceAuthor].filter(Boolean).join(', '),
      content: entry.content,
    });
    onToast('Added to your canvas');
    onJumpToCanvas(card.id);
  };

  return (
    <section className="commonplace-layout" aria-label="Commonplace book">
      <div className="commonplace-container">
        <header className="commonplace-header">
          <div>
            <h2>Quotes</h2>
            <p className="muted-hint">Words and ideas worth keeping.</p>
          </div>
          {!editing && (
            <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
              <Plus size={16} />
              <span>Add quote</span>
            </button>
          )}
        </header>

        {editing && (
          <form ref={form} className="commonplace-composer" onSubmit={handleSubmit}
            key={editing === 'new' ? 'new' : editing.id}
            aria-label={editing === 'new' ? 'New quote' : 'Edit quote'}>
            <textarea
              className="field-textarea"
              rows={3}
              placeholder="Type or paste the words you want to keep"
              aria-label="Quote or thought"
              maxLength={5000}
              value={draft.content}
              onChange={(e) => set('content', e.target.value)}
            />
            <div className="composer-two-col">
              <input type="text" className="field-input" placeholder="Who said it? (optional)" aria-label="Who said it"
                maxLength={120} value={draft.sourceAuthor} onChange={(e) => set('sourceAuthor', e.target.value)} />
              <input type="text" className="field-input" placeholder="Book, film or article (optional)" aria-label="Where it’s from"
                maxLength={200} value={draft.sourceTitle} onChange={(e) => set('sourceTitle', e.target.value)} />
            </div>
            <details className="task-details">
              <summary>More details</summary>
              <div className="quote-details">
                <textarea className="field-textarea" rows={2} placeholder="Why do you like it?" aria-label="Your own note"
                  maxLength={2000} value={draft.reflection} onChange={(e) => set('reflection', e.target.value)} />
                <div className="composer-two-col">
                  <input type="text" className="field-input" placeholder="Page or time, like p. 42" aria-label="Page or time"
                    maxLength={120} value={draft.sourceMeta} onChange={(e) => set('sourceMeta', e.target.value)} />
                  <input type="text" inputMode="url" className="field-input" placeholder="Link to it" aria-label="Link"
                    value={draft.sourceUrl} onChange={(e) => set('sourceUrl', e.target.value)} />
                  <input type="text" className="field-input" placeholder="Tags, like work, life" aria-label="Tags, separated by commas"
                    value={draft.tags} onChange={(e) => set('tags', e.target.value)} />
                  <StudioSelect className="field-select" aria-label="Linked note"
                    value={draft.linkedNoteId} onChange={(next) => set('linkedNoteId', next)}
                    options={[
                      { value: '', label: 'No linked note' },
                      ...spaceNotes.map(n => ({ value: n.id, label: n.title || 'Untitled note' })),
                    ]}
                  />
                </div>
                <div className="choice-row" role="group" aria-label="Type">
                  {KINDS.map((k) => (
                    <button key={k.id} type="button" className="choice" aria-pressed={draft.kind === k.id}
                      onClick={() => set('kind', k.id)}>{k.label}</button>
                  ))}
                </div>
                <div className="picker-row" role="group" aria-label="Color">
                  {TONES.map((t) => (
                    <button key={t.id} type="button" aria-label={t.label} aria-pressed={draft.tone === t.id}
                      className={`tone-dot tone-dot--${t.id} ${draft.tone === t.id ? 'is-current' : ''}`}
                      onClick={() => set('tone', t.id)} />
                  ))}
                </div>
              </div>
            </details>
            <div className="composer-footer-btns">
              <button type="submit" className="btn btn--primary" disabled={!draft.content.trim()}>Save</button>
              <button type="button" className="btn btn--ghost" onClick={close}>Cancel</button>
            </div>
          </form>
        )}

        {state.commonplace.some((c) => c.spaceId === spaceId) && <div className="moodboard-controls">
          <div className="search-box moodboard-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search quotes"
              aria-label="Search quotes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="filter-tabs" role="group" aria-label="Show only">
            <button
              type="button"
              aria-pressed={filterKind === 'all'}
              className={`filter-tab ${filterKind === 'all' ? 'is-active' : ''}`}
              onClick={() => setFilterKind('all')}
            >
              All
            </button>
            {KINDS.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={filterKind === k.id}
                className={`filter-tab ${filterKind === k.id ? 'is-active' : ''}`}
                onClick={() => setFilterKind(k.id)}
              >
                {k.label}s
              </button>
            ))}
          </div>
        </div>}

        {entries.length === 0 && (search.trim() || filterKind !== 'all') ? (
          <div className="empty-panel">
            <h3>Nothing matches</h3>
            <button type="button" className="btn btn--secondary" onClick={() => {
              setSearch('');
              setFilterKind('all');
            }}>
              Show everything
            </button>
          </div>
        ) : entries.length === 0 ? !editing && (
          <div className="empty-panel">
            <h3>No quotes yet</h3>
            <p>Save a line from a book, something a friend said, or a thought of your own.</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setEditing('new')}
            >
              <Plus size={15} />
              <span>Add quote</span>
            </button>
          </div>
        ) : (
          <div className="commonplace-list">
            {entries.map((entry) => {
              const linkedNote = entry.linkedNoteId
                ? state.notes.find((n) => n.id === entry.linkedNoteId)
                : undefined;

              const hasSource = entry.sourceTitle || entry.sourceAuthor || entry.sourceMeta || entry.sourceUrl
                || linkedNote || entry.tags.length > 0;

              return (
                <article key={entry.id} id={'item-' + entry.id}
                  className={`cp-card cp-card--${entry.tone} ${hasSource ? '' : 'cp-card--plain'}`}>
                  {/* Left column: The Quote / Thought */}
                  <div className="cp-card__content">
                    <div className="cp-card__kind-row">
                      <span className="cp-kind-pill">
                        {entry.kind === 'quote' ? <Quote size={12} /> : <Lightbulb size={12} />}
                        <span>{KINDS.find((k) => k.id === entry.kind)?.label}</span>
                      </span>
                      <div className="cp-card__actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="Put on canvas"
                          aria-label="Put on canvas"
                          onClick={() => handlePinToCanvas(entry)}
                        >
                          <LayoutGrid size={14} />
                        </button>
                        <button type="button" className="icon-btn" title="Edit" aria-label="Edit quote"
                          onClick={() => startEdit(entry)}>
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          title="Delete"
                          aria-label="Delete quote"
                          onClick={() => {
                            if (editing && editing !== 'new' && editing.id === entry.id) close();
                            onToast(`Deleted “${quoteLabel(entry)}”`, deleteCommonplace(entry.id));
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <blockquote className="cp-quote-text">
                      {entry.kind === 'quote' || entry.kind === 'excerpt'
                        ? `“${entry.content}”`
                        : entry.content}
                    </blockquote>

                    {entry.reflection && (
                      <p className="cp-reflection">
                        {entry.reflection}
                      </p>
                    )}
                  </div>

                  {/* Right column: Side-by-side Source Panel */}
                  {hasSource && <aside className="cp-card__source" aria-label="Where it’s from">
                    <span className="cp-source-heading">
                      <BookOpen size={13} />
                      <span>From</span>
                    </span>
                    {(entry.sourceTitle || entry.sourceAuthor) && (
                      <strong className="cp-source-title">{entry.sourceTitle || entry.sourceAuthor}</strong>
                    )}
                    {entry.sourceTitle && entry.sourceAuthor && (
                      <span className="cp-source-author">by {entry.sourceAuthor}</span>
                    )}
                    {entry.sourceMeta && (
                      <span className="cp-source-meta">{entry.sourceMeta}</span>
                    )}
                    {safeHttpUrl(entry.sourceUrl) && (
                      <a
                        href={safeHttpUrl(entry.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-action-btn"
                      >
                        <ExternalLink size={13} />
                        <span>Open source</span>
                      </a>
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
                    {entry.tags.length > 0 && (
                      <div className="tag-strip">
                        {entry.tags.map((t) => (
                          <span key={t} className="tag-pill">
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </aside>}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
