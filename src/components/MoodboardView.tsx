import { BOARD_KINDS, moveOnBoard, sortBoard } from '../utils/boardOrder';
import { TitleField } from './TitleField';
import { copyText } from '../utils/clipboard';
import { ColorPicker } from './ColorPicker';
import { StudioDialog } from './StudioDialog';
import { Menu, type MenuItem } from './Popover';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Copy,
  ExternalLink,
  Film,
  FolderOpen,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Link2,
  Palette,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Shapes,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { readUrl, safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import type { CanvasItem, ShowToast } from '../types/workspace';
import {
  buildLinearGradientCss,
  parseBoardMeta,
  resolvePreviewFontFamily,
  type BeforeAfterMeta,
  type FontPairMeta,
  type GradientMeta,
  type IconMeta,
  type UiSnippetMeta,
} from '../utils/boardMeta';
import { freeSpot } from '../utils/canvasGeometry';
import { useAddThings, useLinkPreviews, usePaste } from '../utils/useAddThings';
import type { Place } from '../utils/useAddThings';
import { captionOf, cardLabel } from '../utils/workspaceText';
import { useWide } from '../utils/media';
import { extractPaletteFromUrl } from '../utils/colorPalette';
import { useLanguage, useT, type TranslationKey } from '../i18n/translations';
import { BearPrompt } from './BearMascot';
import { AskClaude } from './AskClaude';
import { ByClaude } from './ClaudeParts';
import { boardPrompt } from '../utils/claudePrompt';
import { LinkPreviewCard } from './LinkPreviewCard';
import { SiteLabel } from './SiteLabel';
import { parseSocialEmbed, safeExternalThumbUrl } from '../utils/linkPreview';

interface MoodboardViewProps {
  initialCardId?: string | null;
  /** Opens the field for a link, asked for from the menu of the header. */
  startLink?: boolean;
  onLinkStarted?: () => void;
  spaceId: string;
  onJumpToCanvas: (cardId: string) => void;
  /** Missing in the demo on the landing page. */
  onOpenClaudeSettings?: () => void;
  onToast: ShowToast;
}

type MoodFilter = 'all' | 'image' | 'swatch' | 'design' | 'link';


export const MoodboardView: React.FC<MoodboardViewProps> = ({
  spaceId, initialCardId, startLink, onLinkStarted,
  onJumpToCanvas,
  onOpenClaudeSettings,
  onToast,
}) => {
  const [lang] = useLanguage();
  const tr = useT();
  const { state, addCanvasItem, updateCanvasItem, deleteCanvasItem, uploadMoodboardImage, addThought, deleteThought } = useWorkspace();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [filter, setFilter] = useState<MoodFilter>('all');
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [activeCollection, setActiveCollection] = useState<string | null>(null);
  const [addingLink, setAddingLink] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const wide = useWide();
  useEffect(() => {
    if (!startLink) return;
    setAddingLink(true);
    linkField.current?.focus();
    onLinkStarted?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startLink]);
  const [linkUrl, setLinkUrl] = useState('');
  const [tagDraft, setTagDraft] = useState('');

  const [lightboxId, setLightboxId] = useState<string | null>(initialCardId ?? null);
  const [extractedPalette, setExtractedPalette] = useState<string[]>([]);

  useEffect(() => {
    if (!lightboxId) {
      setExtractedPalette([]);
      return;
    }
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

  /** Claude only reaches spaces of one's own. */
  const ownSpace = state.spaces.find((s) => s.id === spaceId && !s.isShared);
  const visualItems = useMemo(
    () => sortBoard(state.canvasItems.filter((c) => c.spaceId === spaceId && BOARD_KINDS.has(c.kind))),
    [state.canvasItems, spaceId]
  );

  const allCollections = useMemo(() => {
    const set = new Set<string>();
    for (const item of visualItems) {
      if (item.collection?.trim()) set.add(item.collection.trim());
    }
    return Array.from(set).sort();
  }, [visualItems]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of visualItems) {
      for (const t of item.tags ?? []) set.add(t);
    }
    return Array.from(set).sort();
  }, [visualItems]);

  const filteredItems = useMemo(() => {
    return visualItems.filter((item) => {
      if (filter === 'image' && item.kind !== 'image' && item.kind !== 'ui_snippet' && item.kind !== 'before_after' && item.kind !== 'motion') return false;
      if (filter === 'swatch' && item.kind !== 'swatch' && item.kind !== 'gradient') return false;
      if (filter === 'design' && item.kind !== 'font_pair' && item.kind !== 'gradient' && item.kind !== 'ui_snippet' && item.kind !== 'before_after' && item.kind !== 'icon' && item.kind !== 'motion') return false;
      if (filter === 'link' && item.kind !== 'link') return false;
      if (activeCollection && item.collection !== activeCollection) return false;
      if (activeTag && !(item.tags ?? []).includes(activeTag)) return false;
      if (search.trim()) {
        const q = search.toLowerCase().replace(/^#/, '');
        const hay = `${item.title} ${captionOf(item)} ${item.collection ?? ''} ${item.metaJson ?? ''} ${item.linkUrl ?? ''} ${item.sourceLabel ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visualItems, filter, activeCollection, activeTag, search]);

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
    setActiveCollection(null);
    setSearch('');
    setFilter('all');
  };

  const place: Place = (width, height, placed) => freeSpot(
    [...state.canvasItems.filter((c) => c.spaceId === spaceId), ...placed], width, height
  );
  const { busy, addPhotos, addLink } = useAddThings(spaceId, place, onToast);
  useLinkPreviews(visualItems);

  const handlePhotos = async (files: Iterable<File>) => {
    resetFilters();
    await addPhotos(files);
  };

  usePaste(handlePhotos, (text) => {
    if (readUrl(text)) {
      resetFilters();
      void addLink(text);
      return;
    }
    // Words aren't a picture for the board, but they are never lost.
    const thought = addThought(spaceId, { body: text.slice(0, 50_000) });
    onToast(tr('board.textToThought'), () => { deleteThought(thought.id); });
  });

  const grid = useRef<HTMLDivElement>(null);
  /** The card being dragged, and the one it would come before. Null is the end. */
  const [drag, setDrag] = useState<{ id: string; before: string | null } | null>(null);
  const [moved, setMoved] = useState('');
  const nameOf = (item: CanvasItem) => cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard'));
  const moveCard = (id: string, before: string | null) => {
    const next = moveOnBoard(visualItems, id, before);
    for (const item of visualItems) if (next.has(item.id)) updateCanvasItem({ ...item, boardOrder: next.get(item.id) });
    if (!next.size) return;
    const shown = filteredItems.filter((c) => c.id !== id);
    const at = before === null ? shown.length : shown.findIndex((c) => c.id === before);
    setMoved(tr('board.movedTo', { name: nameOf(visualItems.find((c) => c.id === id)!), at: at + 1, count: filteredItems.length }));
  };
  /** With a filter on, the end is after the last card that is shown, not after everything. */
  const endOfShown = (id: string): string | null => {
    const last = filteredItems.filter((c) => c.id !== id).at(-1);
    const rest = visualItems.filter((c) => c.id !== id);
    return (last && rest[rest.indexOf(last) + 1]?.id) ?? null;
  };
  const step = (id: string, by: -1 | 1) => {
    const at = filteredItems.findIndex((c) => c.id === id);
    if (at + by < 0 || at + by >= filteredItems.length) return;
    moveCard(id, by < 0 ? filteredItems[at - 1].id : filteredItems[at + 2]?.id ?? endOfShown(id));
    // The card moves in the page, which takes the focus away from it.
    window.setTimeout(() => grid.current?.querySelector<HTMLButtonElement>(`[data-card="${CSS.escape(id)}"] .pin-grip`)?.focus(), 0);
  };
  const dragOver = (id: string, x: number, y: number) => {
    const over = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-card]');
    if (!over || !grid.current?.contains(over)) return;
    const target = over.dataset.card!;
    if (target === id) { setDrag({ id, before: id }); return; }
    const box = over.getBoundingClientRect();
    const oneColumn = getComputedStyle(grid.current).gridTemplateColumns.split(' ').length === 1;
    const after = oneColumn ? y > box.top + box.height / 2 : x > box.left + box.width / 2;
    const shown = filteredItems.filter((c) => c.id !== id);
    setDrag({ id, before: after ? shown[shown.findIndex((c) => c.id === target) + 1]?.id ?? endOfShown(id) : target });
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFilters();
    if (!(await addLink(linkUrl))) return;
    // The field stays, for the next one.
    setLinkUrl('');
    linkField.current?.focus();
  };

  const handleAddColors = () => {
    resetFilters();
    const card = addCanvasItem({
      spaceId, kind: 'swatch', ...place(332, 196, []), width: 332, height: 196, tone: 'paper',
      title: tr('board.myColors'), content: '', collection: activeCollection ?? undefined, tags: [],
      swatches: ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'],
    });
    setLightboxId(card.id);
  };

  const handleAddLibraryCard = (
    kind: 'font_pair' | 'gradient' | 'ui_snippet' | 'before_after' | 'icon' | 'motion'
  ) => {
    const col = activeCollection ?? undefined;
    let card: CanvasItem;
    if (kind === 'font_pair') {
      const meta: FontPairMeta = {
        headingFont: 'Bricolage Grotesque',
        bodyFont: 'Plus Jakarta Sans',
        sampleHeading: tr('board.sampleHeading'),
        sampleBody: tr('board.sampleBody'),
      };
      card = addCanvasItem({
        spaceId, kind, ...place(320, 220, []), width: 320, height: 220, tone: 'paper',
        title: tr('board.newFontPair'), content: '', collection: col, tags: ['type'], metaJson: JSON.stringify(meta),
      });
    } else if (kind === 'gradient') {
      const stops = ['#2653F5', '#EC3D96'];
      const meta: GradientMeta = { angle: 135, stops, css: buildLinearGradientCss(135, stops) };
      card = addCanvasItem({
        spaceId, kind, ...place(320, 200, []), width: 320, height: 200, tone: 'paper',
        title: tr('board.newGradient'), content: '', collection: col, tags: ['gradient'], metaJson: JSON.stringify(meta),
      });
    } else if (kind === 'ui_snippet') {
      const meta: UiSnippetMeta = { whyItWorks: tr('board.newUiWhy') };
      card = addCanvasItem({
        spaceId, kind, ...place(320, 240, []), width: 320, height: 240, tone: 'paper',
        title: tr('board.newUi'), content: '', collection: col, tags: ['ui'], metaJson: JSON.stringify(meta),
      });
    } else if (kind === 'before_after') {
      const meta: BeforeAfterMeta = { beforeUrl: '', afterUrl: '', beforeLabel: tr('board.before'), afterLabel: tr('board.after') };
      card = addCanvasItem({
        spaceId, kind, ...place(340, 240, []), width: 340, height: 240, tone: 'paper',
        title: tr('board.newCompare'), content: '', collection: col, tags: ['compare'], metaJson: JSON.stringify(meta),
      });
    } else if (kind === 'icon') {
      const meta: IconMeta = { iconName: 'Sparkles', library: 'Lucide' };
      card = addCanvasItem({
        spaceId, kind, ...place(280, 180, []), width: 280, height: 180, tone: 'paper',
        title: tr('board.newIcon'), content: tr('board.newIconNote'), collection: col, tags: ['icon'], metaJson: JSON.stringify(meta),
      });
    } else {
      card = addCanvasItem({
        spaceId, kind: 'motion', ...place(300, 220, []), width: 300, height: 220, tone: 'paper',
        title: tr('board.newMotion'), content: '220ms spring ease-out', collection: col, tags: ['motion'],
        metaJson: JSON.stringify({ durationNote: '220ms ease-out' }),
      });
    }
    setLightboxId(card.id);
  };

  const remove = (item: CanvasItem) => {
    setLightboxId(null);
    onToast(
      lang === 'id'
        ? `“${cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard'))}” dihapus`
        : `Deleted “${cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard'))}”`,
      deleteCanvasItem(item.id)
    );
  };

  const renderPinCard = (item: CanvasItem) => {
    const imgSrc = safeImageUrl(item.imageUrl);
    const linkHref = safeHttpUrl(item.linkUrl);
    return (
    <article key={item.id} data-card={item.id}
      className={['masonry-pin', drag?.id === item.id && 'is-dragged', drag && drag.id !== item.id && drag.before === item.id && 'drop-before',
        drag && drag.id !== item.id && drag.before === endOfShown(drag.id) && drag.before !== item.id && filteredItems.filter((c) => c.id !== drag.id).at(-1)?.id === item.id && 'drop-after'].filter(Boolean).join(' ')}>
      {item.kind === 'image' && imgSrc && (
        <button
          type="button"
          className="masonry-pin__media"
          onClick={() => setLightboxId(item.id)}
          aria-label={`${tr('aria.openCard')} ${cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard'))}`}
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
              title={tr('aria.copyColor', { hex })}
              aria-label={tr('aria.copyColor', { hex })}
              onClick={() => {
                void copyText(hex, tr('board.copiedColor', { hex }), onToast);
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
                title={tr('aria.copyColor', { hex })}
                aria-label={tr('aria.copyColor', { hex })}
                onClick={() => {
                  void copyText(hex, tr('board.copiedColor', { hex }), onToast);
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
                  void copyText(hex, tr('board.copiedColor', { hex }), onToast);
                }}
              >
                {hex.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {item.kind === 'link' && (() => {
        const linkThumb =
          safeExternalThumbUrl(item.imageUrl) ??
          safeExternalThumbUrl(parseSocialEmbed(item.linkUrl || item.content)?.instantThumbnailUrl);
        return (
          <div className="masonry-pin__link-preview" onClick={() => setLightboxId(item.id)}>
            {linkThumb && (
              <div className="masonry-pin__link-thumb">
                <img src={linkThumb} alt={item.title || ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              </div>
            )}
            <div className="masonry-pin__link-banner"><SiteLabel url={item.linkUrl || item.content} /></div>
          </div>
        );
      })()}

      {item.kind === 'font_pair' && (() => {
        const meta = parseBoardMeta<FontPairMeta>(item.metaJson);
        return (
          <div className="board-font-card" onClick={() => setLightboxId(item.id)}>
            <span className="board-kind-pill">
              <Type size={12} /> {meta?.headingFont || tr('thoughts.heading')} + {meta?.bodyFont || tr('board.body')}
            </span>
            <p
              className="board-font-card__heading"
              style={{ fontFamily: resolvePreviewFontFamily(meta?.headingFont, 'heading') }}
            >
              {meta?.sampleHeading || tr('board.sampleHeading')}
            </p>
            <p
              className="board-font-card__body"
              style={{ fontFamily: resolvePreviewFontFamily(meta?.bodyFont, 'body') }}
            >
              {meta?.sampleBody || tr('board.sampleBody')}
            </p>
          </div>
        );
      })()}

      {item.kind === 'gradient' && (() => {
        const meta = parseBoardMeta<GradientMeta>(item.metaJson);
        const css = meta?.css || 'linear-gradient(135deg, #2653F5, #EC3D96)';
        return (
          <div className="board-gradient-card">
            <div className="board-gradient-swatch" style={{ background: css }} onClick={() => setLightboxId(item.id)} />
            <div className="board-gradient-bar">
              <code>{css}</code>
              <button
                type="button"
                className="btn btn--secondary btn--sm copy-css-btn"
                title={tr('board.copyCss')}
                aria-label={tr('board.copyCss')}
                onClick={() => {
                  void copyText(`background: ${css};`, tr('board.copiedGradient'), onToast);
                }}
              >
                <Copy size={12} />
                <span className="copy-css-btn__label">{tr('board.copyCss')}</span>
              </button>
            </div>
          </div>
        );
      })()}

      {item.kind === 'ui_snippet' && (() => {
        const meta = parseBoardMeta<UiSnippetMeta>(item.metaJson);
        return (
          <div className="board-snippet-card" onClick={() => setLightboxId(item.id)}>
            {imgSrc && <img src={imgSrc} alt={item.title} loading="lazy" decoding="async" />}
            {meta?.whyItWorks && (
              <p className="board-snippet-why">
                <strong>{tr('board.whyItWorks')}</strong> {meta.whyItWorks}
              </p>
            )}
          </div>
        );
      })()}

      {item.kind === 'before_after' && (() => {
        const meta = parseBoardMeta<BeforeAfterMeta>(item.metaJson);
        const beforeSrc = safeImageUrl(meta?.beforeUrl || item.imageUrl);
        const afterSrc = safeImageUrl(meta?.afterUrl);
        return (
          <div className="board-compare-card" onClick={() => setLightboxId(item.id)}>
            <div className="board-compare-slot">
              <span className="board-compare-label">{meta?.beforeLabel || tr('board.before')}</span>
              {beforeSrc ? <img src={beforeSrc} alt={tr('board.before')} loading="lazy" /> : <div className="board-compare-empty">{tr('thoughts.addImage')}</div>}
            </div>
            <div className="board-compare-slot">
              <span className="board-compare-label">{meta?.afterLabel || tr('board.after')}</span>
              {afterSrc ? <img src={afterSrc} alt={tr('board.after')} loading="lazy" /> : <div className="board-compare-empty">{tr('thoughts.addImage')}</div>}
            </div>
          </div>
        );
      })()}

      {item.kind === 'icon' && (() => {
        const meta = parseBoardMeta<IconMeta>(item.metaJson);
        return (
          <div className="board-icon-card" onClick={() => setLightboxId(item.id)}>
            <span className="board-kind-pill">
              <Shapes size={12} /> {meta?.library || tr('board.icon')}
            </span>
            <strong className="board-icon-card__name">{meta?.iconName || item.title}</strong>
          </div>
        );
      })()}

      {item.kind === 'motion' && (
        <div className="board-motion-card" onClick={() => setLightboxId(item.id)}>
          <span className="board-kind-pill">
            <Film size={12} /> {tr('board.motion')}
          </span>
          {imgSrc ? (
            <img src={imgSrc} alt={item.title} loading="lazy" />
          ) : (
            <p className="muted-hint" style={{ margin: 0 }}>{item.linkUrl || tr('board.addMotion')}</p>
          )}
        </div>
      )}

      <div className="masonry-pin__body">
        <div className="masonry-pin__head">
          <h3>
            <button type="button" onClick={() => setLightboxId(item.id)}>
              {cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard'))}
            </button>
          </h3>
          <div className="masonry-pin__actions">
            {filteredItems.length > 1 && (
              <button
                type="button"
                className="icon-btn pin-grip"
                aria-label={tr('board.move', { name: nameOf(item) })}
                title={tr('board.move', { name: nameOf(item) })}
                onPointerDown={(e) => {
                  if (e.button !== 0 || !e.isPrimary) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ id: item.id, before: item.id });
                }}
                onPointerMove={(e) => {
                  if (drag?.id !== item.id || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  dragOver(item.id, e.clientX, e.clientY);
                  // Near the top or bottom the page moves along.
                  const page = grid.current?.closest('.moodboard-layout');
                  const box = page?.getBoundingClientRect();
                  if (page && box) page.scrollTop += e.clientY < box.top + 50 ? -14 : e.clientY > box.bottom - 50 ? 14 : 0;
                }}
                onPointerUp={() => {
                  if (drag?.id === item.id && drag.before !== item.id) moveCard(item.id, drag.before);
                  setDrag(null);
                }}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => {
                  const by = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
                  if (e.key === 'Escape' && drag) { e.stopPropagation(); setDrag(null); }
                  if (!by) return;
                  e.preventDefault();
                  step(item.id, by);
                }}
              >
                <GripVertical size={15} />
              </button>
            )}
            {linkHref && (
              <a
                href={linkHref}
                target="_blank"
                rel="noopener noreferrer"
                className="icon-btn"
                title={tr('common.open')}
                aria-label={tr('common.open')}
              >
                <ExternalLink size={14} />
              </a>
            )}
            <button
              type="button"
              className="icon-btn"
              title={tr('aria.editSpace', { name: cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard')) })}
              aria-label={tr('aria.editSpace', { name: cardLabel(item, tr('board.photoTitle'), tr('board.untitledCard')) })}
              onClick={() => setLightboxId(item.id)}
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--danger"
              title={tr('aria.deleteCard')}
              aria-label={tr('aria.deleteCard')}
              onClick={() => remove(item)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {captionOf(item) && captionOf(item) !== item.linkUrl && (
          <p className="masonry-pin__caption">{captionOf(item)}</p>
        )}

        {(item.collection || item.sourceLabel || item.byClaude || (item.tags && item.tags.length > 0)) && (
          <div className="masonry-pin__footer">
            <ByClaude by={item.byClaude} />
            {item.collection && (
              <button
                type="button"
                className="board-collection-chip"
                onClick={() => setActiveCollection((cur) => (cur === item.collection ? null : item.collection!))}
              >
                <FolderOpen size={11} /> {item.collection}
              </button>
            )}
            {item.sourceLabel && <span className="pin-source-label">{tr('board.from', { name: item.sourceLabel })}</span>}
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

  const closeLink = () => { setAddingLink(false); setLinkUrl(''); addRef.current?.focus({ preventScroll: true }); };
  const more: [Parameters<typeof handleAddLibraryCard>[0], TranslationKey, typeof Type][] = [
    ['font_pair', 'board.fontPair', Type], ['ui_snippet', 'board.uiSnippet', Sparkles], ['before_after', 'board.beforeAfter', Columns2],
    ['gradient', 'board.gradient', Palette], ['icon', 'board.icon', Shapes], ['motion', 'board.motion', Film],
  ];
  const kinds: MenuItem[] = [
    { id: 'photo', label: tr('board.photos'), icon: <ImagePlus size={18} />, onSelect: () => fileInputRef.current?.click() },
    // After the menu has given the focus back to its button.
    { id: 'link', label: tr('board.link'), icon: <Link2 size={18} />, onSelect: () => window.setTimeout(() => { setAddingLink(true); linkField.current?.focus(); }, 0) },
    { id: 'colors', label: tr('board.colors'), icon: <Palette size={18} />, onSelect: handleAddColors },
    ...more.map(([kind, key, Icon], i): MenuItem => ({ id: kind, label: tr(key), icon: <Icon size={18} />, after: i === 0 ? tr('board.more') : undefined, onSelect: () => handleAddLibraryCard(kind) })),
  ];

  return (
    <section
      className="moodboard-layout"
      aria-label={tr('board.title')}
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
            <h2>{tr('board.title')}</h2>
            <p className="muted-hint">{tr('board.subtitle')}</p>
          </div>
          <div className="moodboard-header__actions">
            {wide && (
              <>
                <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                  <ImagePlus size={16} /><span>{tr('board.photos')}</span>
                </button>
                <button type="button" className={`btn btn--secondary ${addingLink ? 'is-active' : ''}`} aria-expanded={addingLink} onClick={() => (addingLink ? closeLink() : setAddingLink(true))}>
                  <Link2 size={16} /><span>{tr('board.link')}</span>
                </button>
              </>
            )}
            <button ref={addRef} type="button" className="btn btn--primary" aria-haspopup="menu" aria-expanded={addOpen} disabled={busy} onClick={() => setAddOpen(!addOpen)}>
              <Plus size={16} /><span>{busy ? tr('board.adding') : tr('board.add')}</span>
            </button>
            {addOpen && <Menu anchor={addRef} label={tr('board.addTitle')} items={kinds} onClose={() => setAddOpen(false)} />}
            {visualItems.length > 0 && ownSpace && onOpenClaudeSettings && (
              <AskClaude className="btn btn--secondary" choices={[{ label: 'claude.ask.board', prompt: (l) => boardPrompt(ownSpace, l) }]} onToast={onToast} onOpenSettings={onOpenClaudeSettings} />
            )}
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
          <form className="link-composer" onSubmit={handleAddLink} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeLink(); } }}>
            <input
              type="text"
              autoComplete="off"
              inputMode="url"
              autoFocus
              ref={linkField}
              className="field-input"
              placeholder={tr('board.linkPlaceholder')}
              aria-label={tr('board.link')}
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
            />
            <button type="submit" className="btn btn--secondary" disabled={!linkUrl.trim() || busy}>
              {busy ? tr('board.adding') : tr('board.addThis')}
            </button>
            <button type="button" className="icon-btn" aria-label={tr('common.close')} title={tr('common.close')} onClick={closeLink}><X size={18} /></button>
          </form>
        )}

        {visualItems.length > 0 && <div className="moodboard-controls">
          <div className="search-box moodboard-search">
            <Search size={15} />
            <input
              type="search"
              autoComplete="off"
              placeholder={tr('board.searchPlaceholder')}
              aria-label={tr('board.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="filter-tabs" role="group" aria-label={tr('aria.showOnly')}>
            {(['all', 'image', 'swatch', 'design', 'link'] as MoodFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                title={tab === 'design' ? tr('board.filterMoreHint') : undefined}
                aria-label={tab === 'design' ? `${tr('board.filterDesign')}: ${tr('board.filterMoreHint')}` : undefined}
                aria-pressed={filter === tab}
                className={`filter-tab ${filter === tab ? 'is-active' : ''}`}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all'
                  ? tr('board.filterAll')
                  : tab === 'image'
                  ? tr('board.filterPhotos')
                  : tab === 'swatch'
                  ? tr('board.filterColors')
                  : tab === 'design'
                  ? tr('board.filterDesign')
                  : tr('board.filterLinks')}
              </button>
            ))}
          </div>
        </div>}

        {allCollections.length > 0 && (
          <div className="board-collections-row" role="group" aria-label={tr('board.collectionLabel')}>
            <button
              type="button"
              aria-pressed={!activeCollection}
              className={`board-collection-chip ${!activeCollection ? 'is-active' : ''}`}
              onClick={() => setActiveCollection(null)}
            >
              {tr('board.allProjects')}
            </button>
            {allCollections.map((col) => (
              <button
                key={col}
                type="button"
                aria-pressed={activeCollection === col}
                className={`board-collection-chip ${activeCollection === col ? 'is-active' : ''}`}
                onClick={() => setActiveCollection((cur) => (cur === col ? null : col))}
              >
                <FolderOpen size={12} /> {col}
                {activeCollection === col && <X size={11} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}

        {allTags.length > 0 && (
          <div className="tag-filter-row" aria-label={tr('board.tagsLabel')}>
            {activeTag && (
              <button
                type="button"
                className="tag-pill tag-pill--active"
                onClick={() => setActiveTag(null)}
              >
                {tr('board.clearTag', { tag: activeTag })}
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

        {filteredItems.length === 0 && (search.trim() || filter !== 'all' || activeTag || activeCollection) ? (
          <div className="empty-panel">
            <h3>{tr('board.nothingMatches')}</h3>
            <button type="button" className="btn btn--secondary" onClick={resetFilters}>
              {tr('board.showEverything')}
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="empty-panel">
            <BearPrompt mood="curious" size={44} line={tr('bear.emptyBoard')} />
          </div>
        ) : (
          <div className="masonry-grid" ref={grid}>{filteredItems.map(renderPinCard)}</div>
        )}
      </div>

      <p className="sr-only" role="status">{moved}</p>

      {/* Lightbox Modal for inspecting & editing a photo pin */}
      {lightboxItem && (
        <StudioDialog
          className="lightbox-backdrop"
          onCancel={() => setLightboxId(null)}
          aria-label={cardLabel(lightboxItem, tr('board.photoTitle'), tr('board.untitledCard'))}
          onClick={() => setLightboxId(null)}
        >
          <div className="lightbox-card" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="icon-btn lightbox-card__close"
              aria-label={tr('common.close')}
              onClick={() => setLightboxId(null)}
            >
              <X size={18} />
            </button>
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
                              title: lightboxItem.title ? tr('board.colorsOf', { name: lightboxItem.title }) : tr('board.extractPalette'),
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
                              void copyText(hex, tr('board.copiedColor', { hex }), onToast);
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
                      <ColorPicker
                        value={hex}
                        aria-label={tr('aria.colorNumber', { number: i + 1 })}
                        onChange={next => updateCanvasItem({
                          ...lightboxItem, swatches: all.map((c, n) => (n === i ? next : c)),
                        })}
                      />
                      <span>{hex.toUpperCase()}</span>
                    </label>
                  ))}
                  <p className="muted-hint">{tr('board.tapColorHint')}</p>
                </div>
              )}
              {lightboxItem.kind === 'font_pair' && (() => {
                const meta = parseBoardMeta<FontPairMeta>(lightboxItem.metaJson) ?? {
                  headingFont: 'Bricolage Grotesque',
                  bodyFont: 'Plus Jakarta Sans',
                  sampleHeading: tr('board.sampleHeading'),
                  sampleBody: tr('board.sampleBody'),
                };
                const patchMeta = (patch: Partial<FontPairMeta>) =>
                  updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ ...meta, ...patch }) });
                return (
                  <div className="board-meta-editor">
                    <div className="board-font-card">
                      <p
                        className="board-font-card__heading"
                        style={{ fontFamily: resolvePreviewFontFamily(meta.headingFont, 'heading') }}
                      >
                        {meta.sampleHeading || tr('thoughts.heading')}
                      </p>
                      <p
                        className="board-font-card__body"
                        style={{ fontFamily: resolvePreviewFontFamily(meta.bodyFont, 'body') }}
                      >
                        {meta.sampleBody || tr('board.body')}
                      </p>
                    </div>
                    <input className="field-input" placeholder={tr('board.headingFont')} value={meta.headingFont} onChange={(e) => patchMeta({ headingFont: e.target.value })} />
                    <input className="field-input" placeholder={tr('board.bodyFont')} value={meta.bodyFont} onChange={(e) => patchMeta({ bodyFont: e.target.value })} />
                    <input className="field-input" placeholder={tr('board.sampleHeadingLabel')} value={meta.sampleHeading ?? ''} onChange={(e) => patchMeta({ sampleHeading: e.target.value })} />
                    <input className="field-input" placeholder={tr('board.sampleBodyLabel')} value={meta.sampleBody ?? ''} onChange={(e) => patchMeta({ sampleBody: e.target.value })} />
                  </div>
                );
              })()}
              {lightboxItem.kind === 'gradient' && (() => {
                const meta = parseBoardMeta<GradientMeta>(lightboxItem.metaJson) ?? {
                  angle: 135,
                  stops: ['#2653F5', '#EC3D96'],
                  css: 'linear-gradient(135deg, #2653F5, #EC3D96)',
                };
                const updateGrad = (angle: number, stops: string[]) => {
                  const css = buildLinearGradientCss(angle, stops);
                  updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ angle, stops, css }) });
                };
                return (
                  <div className="board-meta-editor">
                    <div className="board-gradient-swatch board-gradient-swatch--lg" style={{ background: meta.css }} />
                    <div className="choice-row">
                      {meta.stops.map((stop, idx) => (
                        <label key={idx} className="choice">
                          <ColorPicker aria-label={tr('aria.gradientColor', { number: idx + 1 })} value={stop} onChange={next => updateGrad(meta.angle, meta.stops.map((c, i) => (i === idx ? next : c)))} />
                          <span>{stop.toUpperCase()}</span>
                        </label>
                      ))}
                      <label className="choice">
                        <span>{meta.angle}°</span>
                        <input type="range" min={0} max={360} value={meta.angle} onChange={(e) => updateGrad(Number(e.target.value), meta.stops)} />
                      </label>
                    </div>
                    <button type="button" className="btn btn--secondary btn--sm copy-css-btn" onClick={() => { void copyText(`background: ${meta.css};`, tr('board.copiedGradient'), onToast); }}>
                      <Copy size={13} /> <span>{tr('board.copyCss')}</span>
                    </button>
                  </div>
                );
              })()}
              {lightboxItem.kind === 'ui_snippet' && (() => {
                const meta = parseBoardMeta<UiSnippetMeta>(lightboxItem.metaJson) ?? { whyItWorks: '' };
                return (
                  <div className="board-meta-editor">
                    <label className="btn btn--secondary btn--sm" style={{ alignSelf: 'flex-start' }}>
                      <ImagePlus size={14} /> <span>{tr('board.uploadScreenshot')}</span>
                      <input type="file" accept="image/*" hidden onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        const up = await uploadMoodboardImage(f);
                        updateCanvasItem({ ...lightboxItem, imageUrl: up.imageUrl, storageId: up.storageId, originalSizeBytes: up.originalSizeBytes, fileName: up.fileName });
                      }} />
                    </label>
                    <textarea
                      className="field-input"
                      rows={3}
                      placeholder={tr('board.whyPlaceholder')}
                      value={meta.whyItWorks}
                      onChange={(e) => updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ whyItWorks: e.target.value }) })}
                    />
                  </div>
                );
              })()}
              {lightboxItem.kind === 'before_after' && (() => {
                const meta = parseBoardMeta<BeforeAfterMeta>(lightboxItem.metaJson) ?? { beforeUrl: '', afterUrl: '', beforeLabel: tr('board.before'), afterLabel: tr('board.after') };
                return (
                  <div className="board-meta-editor">
                    <div className="board-compare-card">
                      <div className="board-compare-slot">
                        <span className="board-compare-label">{tr('board.before')}</span>
                        {safeImageUrl(meta.beforeUrl) ? <img src={safeImageUrl(meta.beforeUrl)} alt={tr('board.before')} /> : <div className="board-compare-empty">{tr('board.noImage')}</div>}
                      </div>
                      <div className="board-compare-slot">
                        <span className="board-compare-label">{tr('board.after')}</span>
                        {safeImageUrl(meta.afterUrl) ? <img src={safeImageUrl(meta.afterUrl)} alt={tr('board.after')} /> : <div className="board-compare-empty">{tr('board.noImage')}</div>}
                      </div>
                    </div>
                    <input className="field-input" placeholder={tr('board.beforeUrl')} value={meta.beforeUrl} onChange={(e) => updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ ...meta, beforeUrl: e.target.value }) })} />
                    <input className="field-input" placeholder={tr('board.afterUrl')} value={meta.afterUrl} onChange={(e) => updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ ...meta, afterUrl: e.target.value }) })} />
                  </div>
                );
              })()}
              {lightboxItem.kind === 'icon' && (() => {
                const meta = parseBoardMeta<IconMeta>(lightboxItem.metaJson) ?? { iconName: '', library: '' };
                return (
                  <div className="board-meta-editor">
                    <input className="field-input" placeholder={tr('board.iconName')} value={meta.iconName} onChange={(e) => updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ ...meta, iconName: e.target.value }) })} />
                    <input className="field-input" placeholder={tr('board.iconSet')} value={meta.library ?? ''} onChange={(e) => updateCanvasItem({ ...lightboxItem, metaJson: JSON.stringify({ ...meta, library: e.target.value }) })} />
                  </div>
                );
              })()}
              {lightboxItem.kind === 'motion' && (
                <div className="board-meta-editor">
                  <label className="btn btn--secondary btn--sm" style={{ alignSelf: 'flex-start' }}>
                    <Film size={14} /> <span>{tr('board.uploadGif')}</span>
                    <input type="file" accept="image/gif,image/webp" hidden onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (f.size > 2 * 1024 * 1024) {
                        onToast(tr('board.gifTooBig'));
                        return;
                      }
                      const up = await uploadMoodboardImage(f);
                      updateCanvasItem({ ...lightboxItem, imageUrl: up.imageUrl, storageId: up.storageId, originalSizeBytes: up.originalSizeBytes, fileName: up.fileName });
                    }} />
                  </label>
                </div>
              )}
              {lightboxItem.kind === 'link' && (
                safeHttpUrl(lightboxItem.linkUrl || lightboxItem.content) ? (
                  <LinkPreviewCard
                    url={lightboxItem.linkUrl || lightboxItem.content}
                    title={lightboxItem.title}
                    author={lightboxItem.sourceLabel}
                    thumbnailUrl={lightboxItem.imageUrl}
                    allowEmbed
                  />
                ) : <p className="muted-hint">{lightboxItem.linkUrl}</p>
              )}
            </div>
            <div className="lightbox-card__meta">
              <div className="lightbox-card__top">
                <h3>{tr('board.detailsTitle')}</h3>
              </div>
              <label className="vault-field">
                <span>{tr('board.collectionLabel')}</span>
                <input
                  type="text"
                  autoComplete="off"
                  className="field-input"
                  placeholder={tr('board.collectionPlaceholder')}
                  maxLength={60}
                  value={lightboxItem.collection ?? ''}
                  onChange={(e) =>
                    updateCanvasItem({ ...lightboxItem, collection: e.target.value || undefined })
                  }
                />
              </label>
              <label className="vault-field">
                <span>{tr('board.titleLabel')}</span>
                <TitleField
                  className="field-input"
                  placeholder={lightboxItem.kind === 'image' ? tr('board.photoTitle') : tr('canvas.titlePlaceholder')}
                  value={lightboxItem.title}
                  onChange={(e) => updateCanvasItem({ ...lightboxItem, title: e.target.value })}
                />
              </label>
              <label className="vault-field">
                <span>{tr('board.noteLabel')}</span>
                <textarea
                  className="field-textarea"
                  rows={3}
                  placeholder={tr('board.notePlaceholder')}
                  value={captionOf(lightboxItem) === lightboxItem.linkUrl ? '' : captionOf(lightboxItem)}
                  onChange={(e) => updateCanvasItem({ ...lightboxItem, content: e.target.value })}
                />
              </label>
              <label className="vault-field">
                <span>{tr('board.sourceLabel')}</span>
                <input
                  type="text"
                  autoComplete="off"
                  className="field-input"
                  placeholder={tr('board.sourcePlaceholder')}
                  value={lightboxItem.sourceLabel ?? ''}
                  onChange={(e) =>
                    updateCanvasItem({ ...lightboxItem, sourceLabel: e.target.value })
                  }
                />
              </label>
              <label className="vault-field">
                <span>{tr('board.tagsLabel')}</span>
                <input
                  type="text"
                  autoComplete="off"
                  className="field-input"
                  placeholder={tr('board.tagsPlaceholder')}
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
                  <span>{tr('board.seeOnCanvas')}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--danger"
                  onClick={() => remove(lightboxItem)}
                >
                  <Trash2 size={15} />
                  <span>{tr('common.delete')}</span>
                </button>
              </div>
            </div>
          </div>
        </StudioDialog>
      )}
    </section>
  );
};
