import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  ImagePlus,
  LayoutGrid,
  Link2,
  Palette,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import type { CanvasItem, ShowToast } from '../types/workspace';
import { freeSpot } from '../utils/canvasGeometry';
import { useAddThings, usePaste } from '../utils/useAddThings';
import type { Place } from '../utils/useAddThings';
import { captionOf, cardLabel } from '../utils/workspaceText';
import { extractPaletteFromUrl } from '../utils/colorPalette';
import { useT } from '../i18n/translations';
import { BearPrompt } from './BearMascot';

interface MoodboardViewProps {
  spaceId: string;
  onJumpToCanvas: (cardId: string) => void;
  onToast: ShowToast;
}

type MoodFilter = 'all' | 'image' | 'swatch' | 'link';

export const MoodboardView: React.FC<MoodboardViewProps> = ({
  spaceId,
  onJumpToCanvas,
  onToast,
}) => {
  const tr = useT();
  const { state, addCanvasItem, updateCanvasItem, deleteCanvasItem } = useWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<MoodFilter>('all');
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [addingLink, setAddingLink] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [tagDraft, setTagDraft] = useState('');

  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [extractedPalette, setExtractedPalette] = useState<string[]>([]);

  const previewRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!lightboxId) {
      setExtractedPalette([]);
      return;
    }
    previewRef.current?.showModal();
    const item = state.canvasItems.find((c) => c.id === lightboxId);
    setTagDraft((item?.tags ?? []).join(', '));
    if (item?.kind === 'image') {
      if (item.swatches && item.swatches.length > 0) {
        setExtractedPalette(item.swatches);
      } else if (item.imageUrl) {
        setExtractedPalette([]);
        void extractPaletteFromUrl(item.imageUrl, 5).then((colors) => {
          if (colors.length > 0) setExtractedPalette(colors);
        });
      }
    } else {
      setExtractedPalette([]);
    }
  }, [lightboxId]);

  const visualItems = useMemo(() => {
    return state.canvasItems
      .filter((c) => c.spaceId === spaceId && (c.kind === 'image' || c.kind === 'swatch' || c.kind === 'link'))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [state.canvasItems, spaceId]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of visualItems) {
      for (const t of item.tags ?? []) set.add(t);
    }
    return Array.from(set).sort();
  }, [visualItems]);

  const filteredItems = useMemo(() => {
    return visualItems.filter((item) => {
      if (filter !== 'all' && item.kind !== filter) return false;
      if (activeTag && !(item.tags ?? []).includes(activeTag)) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${item.title} ${captionOf(item)} ${item.linkUrl ?? ''} ${item.sourceLabel ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visualItems, filter, activeTag, search]);

  const lightboxItem = useMemo(
    () => visualItems.find((i) => i.id === lightboxId) ?? null,
    [visualItems, lightboxId]
  );

  const parseTags = (raw: string): string[] =>
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^#/, ''))
      .filter(Boolean);

  const resetFilters = () => {
    setActiveTag(null);
    setSearch('');
    setFilter('all');
  };

  const place: Place = (width, height, placed) => freeSpot(
    [...state.canvasItems.filter((c) => c.spaceId === spaceId), ...placed], width, height
  );
  const { busy, addPhotos, addLink } = useAddThings(spaceId, place, onToast);

  const handlePhotos = async (files: Iterable<File>) => {
    resetFilters();
    await addPhotos(files);
  };

  usePaste(handlePhotos, (text) => {
    resetFilters();
    void addLink(text);
  });

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFilters();
    if (!(await addLink(linkUrl))) return;
    setLinkUrl('');
    setAddingLink(false);
  };

  const handleAddColors = () => {
    resetFilters();
    const card = addCanvasItem({
      spaceId, kind: 'swatch', ...place(332, 196, []), width: 332, height: 196, tone: 'paper',
      title: 'My colors', content: '', tags: [],
      swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
    });
    setLightboxId(card.id);
  };

  const remove = (item: CanvasItem) => {
    setLightboxId(null);
    onToast(`Deleted “${cardLabel(item)}”`, deleteCanvasItem(item.id));
  };

  const renderPinCard = (item: CanvasItem) => {
    const imgSrc = safeImageUrl(item.imageUrl);
    const linkHref = safeHttpUrl(item.linkUrl);
    return (
    <article key={item.id} className="masonry-pin">
      {item.kind === 'image' && imgSrc && (
        <button
          type="button"
          className="masonry-pin__media"
          onClick={() => setLightboxId(item.id)}
          aria-label={`Open ${cardLabel(item)}`}
        >
          <img src={imgSrc} alt={item.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
        </button>
      )}
      {item.kind === 'image' && item.swatches && item.swatches.length > 0 && (
        <div className="pin-auto-palette" aria-label={tr('board.extractPalette')}>
          {item.swatches.map((hex, i) => (
            <button
              key={`${item.id}-ap-${i}`}
              type="button"
              className="pin-auto-palette__dot"
              style={{ backgroundColor: hex }}
              title={`Copy ${hex}`}
              aria-label={`Copy ${hex}`}
              onClick={() => {
                navigator.clipboard?.writeText(hex);
                onToast(`Copied ${hex}`);
              }}
            />
          ))}
        </div>
      )}

      {item.kind === 'swatch' && (
        <div className="masonry-pin__swatch-wrap">
          <div className="masonry-pin__swatches">
            {(item.swatches ?? []).map((hex, i) => (
              <button
                key={`${item.id}-${i}`}
                type="button"
                className="masonry-swatch-bar"
                style={{ backgroundColor: hex }}
                title={`Copy ${hex}`}
                aria-label={`Copy ${hex}`}
                onClick={() => {
                  navigator.clipboard?.writeText(hex);
                  onToast(`Copied ${hex}`);
                }}
              />
            ))}
          </div>
          <div className="masonry-hex-list">
            {(item.swatches ?? []).map((hex, i) => (
              <button
                key={`${item.id}-lbl-${i}`}
                type="button"
                className="masonry-hex-chip"
                onClick={() => {
                  navigator.clipboard?.writeText(hex);
                  onToast(`Copied ${hex}`);
                }}
              >
                {hex.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {item.kind === 'link' && (
        <div className="masonry-pin__link-banner">
          <Link2 size={18} />
          <span>{item.linkUrl || item.content}</span>
        </div>
      )}

      <div className="masonry-pin__body">
        <div className="masonry-pin__head">
          <h3>
            <button type="button" onClick={() => setLightboxId(item.id)}>{cardLabel(item)}</button>
          </h3>
          <div className="masonry-pin__actions">
            {linkHref && (
              <a
                href={linkHref}
                target="_blank"
                rel="noopener noreferrer"
                className="icon-btn"
                title="Open link"
                aria-label="Open link"
              >
                <ExternalLink size={14} />
              </a>
            )}
            <button
              type="button"
              className="icon-btn"
              title="Edit"
              aria-label={`Edit ${cardLabel(item)}`}
              onClick={() => setLightboxId(item.id)}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              title="Delete"
              aria-label={`Delete ${cardLabel(item)}`}
              onClick={() => remove(item)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {captionOf(item) && captionOf(item) !== item.linkUrl && (
          <p className="masonry-pin__caption">{captionOf(item)}</p>
        )}

        {(item.sourceLabel || (item.tags && item.tags.length > 0)) && (
          <div className="masonry-pin__footer">
            {item.sourceLabel && <span className="pin-source-label">From {item.sourceLabel}</span>}
            {item.tags && item.tags.length > 0 && (
              <div className="tag-strip">
                {item.tags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="tag-pill"
                    onClick={() => setActiveTag((cur) => (cur === t ? null : t))}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </article>
    );
  };

  const photoButton = (label: string) => (
    <button type="button" className="btn btn--primary" disabled={busy} onClick={() => fileInputRef.current?.click()}>
      <ImagePlus size={16} />
      <span>{busy ? 'Adding…' : label}</span>
    </button>
  );

  return (
    <section
      className="moodboard-layout"
      aria-label="Board"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void handlePhotos(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="moodboard-container">
        <header className="moodboard-header">
          <div>
            <h2>Board</h2>
            <p className="muted-hint">Photos, links and colors. Drop, paste or add them here.</p>
          </div>
          <div className="moodboard-header__actions">
            <button type="button" className="btn btn--secondary" onClick={handleAddColors}>
              <Palette size={15} />
              <span>Colors</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              aria-expanded={addingLink}
              onClick={() => setAddingLink(!addingLink)}
            >
              {addingLink ? <X size={16} /> : <Link2 size={16} />}
              <span>Link</span>
            </button>
            {photoButton('Photos')}
          </div>
        </header>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void handlePhotos(files);
          }}
        />

        {addingLink && (
          <form className="link-composer" onSubmit={handleAddLink}>
            <input
              type="text"
              inputMode="url"
              autoFocus
              className="field-input"
              placeholder="Paste a link to a page or a picture"
              aria-label="Web address"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
            />
            <button type="submit" className="btn btn--primary" disabled={!linkUrl.trim() || busy}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </form>
        )}

        {visualItems.length > 0 && <div className="moodboard-controls">
          <div className="search-box moodboard-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search the board"
              aria-label="Search the board"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="filter-tabs" role="group" aria-label="Show only">
            {(['all', 'image', 'swatch', 'link'] as MoodFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={filter === tab}
                className={`filter-tab ${filter === tab ? 'is-active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all'
                  ? 'All'
                  : tab === 'image'
                  ? 'Photos'
                  : tab === 'swatch'
                  ? 'Colors'
                  : 'Links'}
              </button>
            ))}
          </div>
        </div>}

        {allTags.length > 0 && (
          <div className="tag-filter-row" aria-label="Filter by tag">
            {activeTag && (
              <button
                type="button"
                className="tag-pill tag-pill--active"
                onClick={() => setActiveTag(null)}
              >
                Clear #{activeTag}
                <X size={11} />
              </button>
            )}
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`tag-pill ${activeTag === tag ? 'tag-pill--active' : ''}`}
                onClick={() => setActiveTag((cur) => (cur === tag ? null : tag))}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        {filteredItems.length === 0 && (search.trim() || filter !== 'all' || activeTag) ? (
          <div className="empty-panel">
            <h3>Nothing matches</h3>
            <button type="button" className="btn btn--secondary" onClick={resetFilters}>
              Show everything
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="empty-panel">
            <BearPrompt mood="curious" size={44} line={tr('bear.emptyBoard')}>
              <div style={{ marginTop: 6 }}>{photoButton('Add photos')}</div>
            </BearPrompt>
          </div>
        ) : (
          <div className="masonry-grid">{filteredItems.map(renderPinCard)}</div>
        )}
      </div>

      {/* Lightbox Modal for inspecting & editing a photo pin */}
      {lightboxItem && (
        <dialog
          ref={previewRef}
          className="lightbox-backdrop"
          onCancel={() => setLightboxId(null)}
          aria-label={cardLabel(lightboxItem)}
          onClick={() => setLightboxId(null)}
        >
          <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-card__media">
              {safeImageUrl(lightboxItem.imageUrl) && (
                <>
                  <img
                    src={safeImageUrl(lightboxItem.imageUrl)}
                    alt={lightboxItem.title}
                    referrerPolicy="no-referrer"
                  />
                  {extractedPalette.length > 0 && (
                    <div className="lightbox-palette">
                      <div className="lightbox-palette__head">
                        <span>{tr('board.extractPalette')}</span>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => {
                            addCanvasItem({
                              spaceId,
                              kind: 'swatch',
                              ...place(332, 196, []),
                              width: 332,
                              height: 196,
                              tone: 'paper',
                              title: lightboxItem.title ? `${lightboxItem.title} colors` : tr('board.extractPalette'),
                              content: '',
                              swatches: extractedPalette,
                              tags: lightboxItem.tags ?? [],
                            });
                            onToast(tr('board.paletteSaved'));
                          }}
                        >
                          <Palette size={13} />
                          <span>{tr('board.savePalette')}</span>
                        </button>
                      </div>
                      <div className="masonry-hex-list">
                        {extractedPalette.map((hex, idx) => (
                          <button
                            key={`lb-${idx}-${hex}`}
                            type="button"
                            className="masonry-hex-chip"
                            onClick={() => {
                              navigator.clipboard?.writeText(hex);
                              onToast(`Copied ${hex}`);
                            }}
                          >
                            <span className="palette-chip-dot" style={{ backgroundColor: hex }} />
                            {hex.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
              {lightboxItem.kind === 'swatch' && (
                <div className="color-editor">
                  {(lightboxItem.swatches ?? []).map((hex, i, all) => (
                    <label key={i}>
                      <input
                        type="color"
                        value={hex}
                        aria-label={`Color ${i + 1}`}
                        onChange={(e) => updateCanvasItem({
                          ...lightboxItem, swatches: all.map((c, n) => (n === i ? e.target.value : c)),
                        })}
                      />
                      <span>{hex.toUpperCase()}</span>
                    </label>
                  ))}
                  <p className="muted-hint">Tap a color to change it.</p>
                </div>
              )}
              {lightboxItem.kind === 'link' && (
                safeHttpUrl(lightboxItem.linkUrl) ? (
                  <a className="btn btn--secondary" href={safeHttpUrl(lightboxItem.linkUrl)} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={15} /> <span>Open link</span>
                  </a>
                ) : <p className="muted-hint">{lightboxItem.linkUrl}</p>
              )}
            </div>
            <div className="lightbox-card__meta">
              <div className="lightbox-card__top">
                <h3>Details</h3>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close"
                  onClick={() => setLightboxId(null)}
                >
                  <X size={18} />
                </button>
              </div>
              <label className="vault-field">
                <span>Title</span>
                <input
                  type="text"
                  className="field-input"
                  value={lightboxItem.title}
                  onChange={(e) => updateCanvasItem({ ...lightboxItem, title: e.target.value })}
                />
              </label>
              <label className="vault-field">
                <span>Note</span>
                <textarea
                  className="field-textarea"
                  rows={3}
                  placeholder="Why did you save it?"
                  value={captionOf(lightboxItem) === lightboxItem.linkUrl ? '' : captionOf(lightboxItem)}
                  onChange={(e) => updateCanvasItem({ ...lightboxItem, content: e.target.value })}
                />
              </label>
              <label className="vault-field">
                <span>Where it’s from</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder="A site, shop or person"
                  value={lightboxItem.sourceLabel ?? ''}
                  onChange={(e) =>
                    updateCanvasItem({ ...lightboxItem, sourceLabel: e.target.value })
                  }
                />
              </label>
              <label className="vault-field">
                <span>Tags</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder="summer, blue"
                  value={tagDraft}
                  onChange={(e) => {
                    setTagDraft(e.target.value);
                    updateCanvasItem({ ...lightboxItem, tags: Array.from(new Set(parseTags(e.target.value))) });
                  }}
                />
              </label>
              <div className="lightbox-card__actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    setLightboxId(null);
                    onJumpToCanvas(lightboxItem.id);
                  }}
                >
                  <LayoutGrid size={15} />
                  <span>See on canvas</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--danger"
                  onClick={() => remove(lightboxItem)}
                >
                  <Trash2 size={15} />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
};
