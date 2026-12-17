import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  ImagePlus,
  LayoutGrid,
  Link2,
  Palette,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import type { CanvasItem } from '../types/workspace';

interface MoodboardViewProps {
  spaceId: string;
  onJumpToCanvas: (cardId: string) => void;
  onToast: (message: string) => void;
}

type MoodFilter = 'all' | 'image' | 'swatch' | 'link';

export const MoodboardView: React.FC<MoodboardViewProps> = ({
  spaceId,
  onJumpToCanvas,
  onToast,
}) => {
  const { state, addCanvasItem, updateCanvasItem, deleteCanvasItem, uploadMoodboardImage } =
    useWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<MoodFilter>('all');
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [imageUrl, setImageUrl] = useState('');
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [uploading, setUploading] = useState(false);

  const [lightboxId, setLightboxId] = useState<string | null>(null);

  const previewRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (lightboxId) previewRef.current?.showModal();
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
        const hay = `${item.title} ${item.content} ${item.sourceLabel ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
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

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const file = files[0];
      const uploaded = await uploadMoodboardImage(file);
      const aspect = uploaded.height / Math.max(1, uploaded.width);
      const cardW = 280;
      const cardH = Math.min(420, Math.max(210, Math.round(cardW * aspect) + 64));

      addCanvasItem({
        spaceId,
        kind: 'image',
        x: 100 + Math.round(Math.random() * 420),
        y: 80 + Math.round(Math.random() * 260),
        width: cardW,
        height: cardH,
        tone: 'paper',
        title: title.trim() || file.name.replace(/\.[^.]+$/, ''),
        content: caption.trim() || `Compressed WebP (${uploaded.sizeKb} KB)`,
        imageUrl: uploaded.imageUrl,
        storageId: uploaded.storageId,
        tags: parseTags(tagsInput).length > 0 ? parseTags(tagsInput) : ['moodboard'],
        sourceLabel: sourceLabel.trim() || undefined,
      });

      resetFilters();
      setTitle('');
      setCaption('');
      setSourceLabel('');
      setTagsInput('');
      setShowAddForm(false);
      onToast(`Pinned photo (${uploaded.sizeKb} KB) to moodboard & canvas`);
    } catch {
      onToast('Could not upload that image');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddUrlPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!safeHttpUrl(imageUrl)) {
      onToast('Enter an image address starting with https:// or http://');
      return;
    }
    resetFilters();
    addCanvasItem({
      spaceId,
      kind: 'image',
      x: 100 + Math.round(Math.random() * 420),
      y: 80 + Math.round(Math.random() * 260),
      width: 280,
      height: 320,
      tone: 'paper',
      title: title.trim() || 'Visual reference',
      content: caption.trim() || 'Saved image URL',
      imageUrl: imageUrl.trim(),
      tags: parseTags(tagsInput).length > 0 ? parseTags(tagsInput) : ['inspo'],
      sourceLabel: sourceLabel.trim() || undefined,
    });
    setImageUrl('');
    setTitle('');
    setCaption('');
    setSourceLabel('');
    setTagsInput('');
    setShowAddForm(false);
    onToast('Pinned image link to moodboard & canvas');
  };

  const handleAddPalettePin = () => {
    resetFilters();
    addCanvasItem({
      spaceId,
      kind: 'swatch',
      x: 140 + Math.round(Math.random() * 340),
      y: 100 + Math.round(Math.random() * 220),
      width: 332,
      height: 196,
      tone: 'paper',
      title: 'Fresh color study',
      content: 'Click any swatch to copy hex',
      swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
      tags: ['palette'],
    });
    onToast('Added color palette pin');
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
          aria-label={`Inspect ${item.title}`}
        >
          <img src={imgSrc} alt={item.title} loading="lazy" referrerPolicy="no-referrer" />
        </button>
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
          <h3>{item.title}</h3>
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
              title="See on infinite canvas"
              aria-label="See on canvas"
              onClick={() => onJumpToCanvas(item.id)}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              title="Delete pin"
              aria-label="Delete pin"
              onClick={() => {
                if (!window.confirm('Delete this pin from the board and canvas?')) return;
                deleteCanvasItem(item.id);
                onToast('Removed pin');
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {item.content && item.kind !== 'link' && (
          <p className="masonry-pin__caption">{item.content}</p>
        )}

        {(item.sourceLabel || (item.tags && item.tags.length > 0)) && (
          <div className="masonry-pin__footer">
            {item.sourceLabel && <span className="pin-source-label">Source: {item.sourceLabel}</span>}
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

  return (
    <section className="moodboard-layout" aria-label="Moodboard">
      <div className="moodboard-container">
        <header className="moodboard-header">
          <div>
            <h2>Moodboard</h2>
            <p className="muted-hint">Photos, palettes and links from your canvas.</p>
          </div>
          <div className="moodboard-header__actions">
            <button type="button" className="btn btn--secondary" onClick={handleAddPalettePin}>
              <Palette size={15} />
              <span>Palette</span>
            </button>
            <button
              type="button"
              className="btn btn--primary"
              aria-expanded={showAddForm}
              onClick={() => setShowAddForm((v) => !v)}
            >
              {showAddForm ? <X size={16} /> : <Plus size={16} />}
              <span>{showAddForm ? 'Close' : 'Add pin'}</span>
            </button>
          </div>
        </header>

        {showAddForm && (
          <div className="moodboard-composer">
            <div className="moodboard-composer__upload">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => handleUploadFiles(e.target.files)}
              />
              <button
                type="button"
                className="btn btn--primary btn--full"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} />
                <span>{uploading ? 'Compressing WebP...' : 'Upload photo from device'}</span>
              </button>
              <span className="muted-hint">Auto-compressed to ~100 KB WebP</span>
            </div>

            <form className="moodboard-composer__form" onSubmit={handleAddUrlPin}>
              <input
                type="url"
                className="field-input"
                placeholder="Or paste an image URL"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                required
              />
              <input
                type="text"
                className="field-input"
                placeholder="Pin title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <input
                type="text"
                className="field-input"
                placeholder="Why you saved it / styling note"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
              <div className="moodboard-composer__row">
                <input
                  type="text"
                  className="field-input"
                  placeholder="Source (e.g. Pinterest, Cosmos, Are.na)"
                  value={sourceLabel}
                  onChange={(e) => setSourceLabel(e.target.value)}
                />
                <input
                  type="text"
                  className="field-input"
                  placeholder="Tags (comma separated: styling, blue)"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                />
                <button type="submit" className="btn btn--primary">
                  <ImagePlus size={15} />
                  <span>Pin URL</span>
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="moodboard-controls">
          <div className="search-box moodboard-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search pins, sources, or tags..."
              aria-label="Search moodboard"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="filter-tabs" role="group" aria-label="Filter pin types">
            {(['all', 'image', 'swatch', 'link'] as MoodFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={filter === tab}
                className={`filter-tab ${filter === tab ? 'is-active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all'
                  ? 'All pins'
                  : tab === 'image'
                  ? 'Photos'
                  : tab === 'swatch'
                  ? 'Palettes'
                  : 'Links'}
              </button>
            ))}
          </div>
        </div>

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
            <h3>No matching pins</h3>
            <button type="button" className="btn btn--secondary" onClick={resetFilters}>
              Clear filters
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="empty-panel">
            <h3>No pins yet</h3>
            <p>Upload a photo or paste an image link to start your board.</p>
            <button type="button" className="btn btn--primary" onClick={() => setShowAddForm(true)}>
              <Plus size={15} />
              <span>Add first pin</span>
            </button>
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
          aria-label={lightboxItem.title}
          onClick={() => setLightboxId(null)}
        >
          <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-card__media">
              {safeImageUrl(lightboxItem.imageUrl) && (
                <img
                  src={safeImageUrl(lightboxItem.imageUrl)}
                  alt={lightboxItem.title}
                  referrerPolicy="no-referrer"
                />
              )}
            </div>
            <div className="lightbox-card__meta">
              <div className="lightbox-card__top">
                <h3>Pin details</h3>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close preview"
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
                <span>Caption / why it works</span>
                <textarea
                  className="field-textarea"
                  rows={3}
                  value={lightboxItem.content}
                  onChange={(e) => updateCanvasItem({ ...lightboxItem, content: e.target.value })}
                />
              </label>
              <label className="vault-field">
                <span>Source</span>
                <input
                  type="text"
                  className="field-input"
                  placeholder="Where did you find this?"
                  value={lightboxItem.sourceLabel ?? ''}
                  onChange={(e) =>
                    updateCanvasItem({ ...lightboxItem, sourceLabel: e.target.value })
                  }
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
                  <span>Open on canvas</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--danger"
                  onClick={() => {
                    if (!window.confirm('Delete this pin from the board and canvas?')) return;
                    deleteCanvasItem(lightboxItem.id);
                    setLightboxId(null);
                    onToast('Deleted pin');
                  }}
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
