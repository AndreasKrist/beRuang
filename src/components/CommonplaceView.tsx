import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  FileText,
  LayoutGrid,
  Plus,
  Quote,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { safeHttpUrl } from '../utils/safeUrl';
import type { CardTone, CommonplaceKind } from '../types/workspace';

interface CommonplaceViewProps {
  spaceId: string;
  onOpenNote: (noteId: string) => void;
  onJumpToCanvas: (cardId: string) => void;
  onToast: (message: string) => void;
}

const KINDS: { id: CommonplaceKind; label: string }[] = [
  { id: 'quote', label: 'Quote' },
  { id: 'thought', label: 'Thought' },
  { id: 'excerpt', label: 'Excerpt' },
  { id: 'reference', label: 'Reference' },
];

const TONES: CardTone[] = ['marigold', 'cobalt', 'vermilion', 'mint', 'orchid', 'paper'];

export const CommonplaceView: React.FC<CommonplaceViewProps> = ({
  spaceId,
  onOpenNote,
  onJumpToCanvas,
  onToast,
}) => {
  const { state, addCommonplace, deleteCommonplace, addCanvasItem } = useWorkspace();

  const [filterKind, setFilterKind] = useState<'all' | CommonplaceKind>('all');
  const [search, setSearch] = useState('');
  const [showComposer, setShowComposer] = useState(false);

  const [kind, setKind] = useState<CommonplaceKind>('quote');
  const [content, setContent] = useState('');
  const [reflection, setReflection] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceAuthor, setSourceAuthor] = useState('');
  const [sourceMeta, setSourceMeta] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [tone, setTone] = useState<CardTone>('marigold');
  const [linkedNoteId, setLinkedNoteId] = useState('');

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
    if (!content.trim() || !sourceTitle.trim()) return;

    const cleanUrl = sourceUrl.trim()
      ? /^https?:\/\//i.test(sourceUrl.trim())
        ? sourceUrl.trim()
        : `https://${sourceUrl.trim()}`
      : undefined;

    const tags = tagsRaw
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
      .filter(Boolean);

    addCommonplace({
      spaceId,
      kind,
      content: content.trim(),
      reflection: reflection.trim() || undefined,
      sourceTitle: sourceTitle.trim(),
      sourceAuthor: sourceAuthor.trim() || undefined,
      sourceMeta: sourceMeta.trim() || undefined,
      sourceUrl: cleanUrl,
      tags,
      tone,
      linkedNoteId: linkedNoteId || undefined,
    });

    setFilterKind('all');
    setSearch('');
    setContent('');
    setReflection('');
    setSourceTitle('');
    setSourceAuthor('');
    setSourceMeta('');
    setSourceUrl('');
    setTagsRaw('');
    setLinkedNoteId('');
    setShowComposer(false);
    onToast('Saved to your Commonplace book');
  };

  const handlePinToCanvas = (
    text: string,
    source: string,
    author: string | undefined,
    cardTone: CardTone
  ) => {
    const card = addCanvasItem({
      spaceId,
      kind: 'sticky',
      x: 120 + Math.round(Math.random() * 240),
      y: 100 + Math.round(Math.random() * 180),
      width: 300,
      height: 205,
      tone: cardTone,
      title: author ? `${source} — ${author}` : source,
      content: `"${text}"`,
    });
    onToast('Pinned quote onto your canvas');
    onJumpToCanvas(card.id);
  };

  return (
    <section className="commonplace-layout" aria-label="Commonplace book">
      <div className="commonplace-container">
        <header className="commonplace-header">
          <div>
            <h2>Commonplace book</h2>
            <p className="muted-hint">Keep your quotes and thoughts alongside their sources.</p>
          </div>
          <button
            type="button"
            className="btn btn--primary"
            aria-expanded={showComposer}
            onClick={() => setShowComposer((v) => !v)}
          >
            {showComposer ? <X size={16} /> : <Plus size={16} />}
            <span>{showComposer ? 'Close' : 'New entry'}</span>
          </button>
        </header>

        {showComposer && (
          <form className="commonplace-composer" onSubmit={handleSubmit}>
            <div className="commonplace-composer__grid">
              {/* Left side: The Quote / Thought */}
              <div className="commonplace-composer__col">
                <div className="composer-section-head">
                  <Quote size={15} />
                  <h4>The quote, thought, or finding</h4>
                </div>
                <div className="filter-tabs">
                  {KINDS.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      className={`filter-tab ${kind === k.id ? 'is-active' : ''}`}
                      aria-pressed={kind === k.id}
                      onClick={() => setKind(k.id)}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
                <textarea
                  className="field-textarea"
                  rows={4}
                  placeholder="Write or paste the quote, lyric, idea, or passage you want to keep..."
                  maxLength={5000}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  required
                />
                <textarea
                  className="field-textarea"
                  rows={2}
                  placeholder="Your own reflection / why it resonated (optional)"
                  maxLength={2000}
                  value={reflection}
                  onChange={(e) => setReflection(e.target.value)}
                />
              </div>

              {/* Right side: Where the source came from */}
              <div className="commonplace-composer__col commonplace-composer__source">
                <div className="composer-section-head">
                  <BookOpen size={15} />
                  <h4>Where it came from (source)</h4>
                </div>
                <input
                  type="text"
                  className="field-input"
                  placeholder="Source title (Book, film, article, podcast, talk...)"
                  maxLength={200}
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  required
                />
                <div className="composer-two-col">
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Author / creator"
                    maxLength={120}
                    value={sourceAuthor}
                    onChange={(e) => setSourceAuthor(e.target.value)}
                  />
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Page / timestamp (e.g. p. 42)"
                    maxLength={120}
                    value={sourceMeta}
                    onChange={(e) => setSourceMeta(e.target.value)}
                  />
                </div>
                <input
                  type="text"
                  className="field-input"
                  placeholder="Source link URL (optional)"
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
                <div className="composer-two-col">
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Tags (comma separated)"
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                  />
                  <select
                    className="field-select"
                    aria-label="Link to note"
                    value={linkedNoteId}
                    onChange={(e) => setLinkedNoteId(e.target.value)}
                  >
                    <option value="">Link to a note (optional)</option>
                    {spaceNotes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || 'Untitled note'}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="composer-footer-row">
                  <div className="picker-row" aria-label="Entry accent color">
                    {TONES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tone-dot tone-dot--${t} ${tone === t ? 'is-current' : ''}`}
                        aria-label={`Accent ${t}`}
                        onClick={() => setTone(t)}
                      />
                    ))}
                  </div>
                  <div className="composer-footer-btns">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setShowComposer(false)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn btn--primary">
                      Save entry
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </form>
        )}

        <div className="moodboard-controls">
          <div className="search-box moodboard-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search entries, sources or tags"
              aria-label="Search commonplace entries"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="filter-tabs" role="group" aria-label="Filter commonplace entries">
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
        </div>

        {entries.length === 0 && (search.trim() || filterKind !== 'all') ? (
          <div className="empty-panel">
            <h3>No matching entries</h3>
            <button type="button" className="btn btn--secondary" onClick={() => {
              setSearch('');
              setFilterKind('all');
            }}>
              Clear filters
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className="empty-panel">
            <h3>No entries yet</h3>
            <p>Save a passage from a book, a line from a film or a thought of your own.</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setShowComposer(true)}
            >
              <Plus size={15} />
              <span>Save first entry</span>
            </button>
          </div>
        ) : (
          <div className="commonplace-list">
            {entries.map((entry) => {
              const linkedNote = entry.linkedNoteId
                ? state.notes.find((n) => n.id === entry.linkedNoteId)
                : undefined;

              return (
                <article key={entry.id} className={`cp-card cp-card--${entry.tone}`}>
                  {/* Left column: The Quote / Thought */}
                  <div className="cp-card__content">
                    <div className="cp-card__kind-row">
                      <span className="cp-kind-pill">
                        {entry.kind === 'quote' ? <Quote size={12} /> : <Sparkles size={12} />}
                        <span>{entry.kind}</span>
                      </span>
                      <div className="cp-card__actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="Pin quote onto canvas"
                          aria-label="Pin to canvas"
                          onClick={() =>
                            handlePinToCanvas(
                              entry.content,
                              entry.sourceTitle,
                              entry.sourceAuthor,
                              entry.tone
                            )
                          }
                        >
                          <LayoutGrid size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          title="Delete entry"
                          aria-label="Delete entry"
                          onClick={() => {
                            if (!window.confirm('Delete this entry and its source details?')) return;
                            deleteCommonplace(entry.id);
                            onToast('Removed commonplace entry');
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
                        <strong>Note:</strong> {entry.reflection}
                      </p>
                    )}
                  </div>

                  {/* Right column: Side-by-side Source Panel */}
                  <aside className="cp-card__source" aria-label="Source details">
                    <span className="cp-source-heading">
                      <BookOpen size={13} />
                      <span>Source</span>
                    </span>
                    <strong className="cp-source-title">{entry.sourceTitle}</strong>
                    {entry.sourceAuthor && (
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
                  </aside>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
