import React, { lazy, Suspense, useMemo, useState } from 'react';
import { BookmarkPlus, CloudUpload, Component, FileText, Image as ImageIcon, LayoutTemplate, Layers, Palette, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useStore } from 'zustand';
import { useLanguage } from '../../i18n/translations';
import type { Actions } from '../actions';
import { childrenOf } from '../model/document';
import { extractSpaceLibrary, insertLibraryComponent, type LibraryComponentEntry, type SpaceComponentLibrary } from '../model/library';
import { STARTER_KIT_ITEMS, type StarterKitId } from '../model/starterKit';
import { insertTemplate, type DesignTemplate } from '../model/templates';
import { importPaletteColors } from '../model/styles';
import type { ExportsApi } from '../files';
import { SavedExports } from './SavedExports';
import { useKept } from './kept';
import { useSay, kitSize, KIT_NAMES, shownName, type StringKey } from '../strings';
import { EditableName, focusCanvas, IconButton, Section } from './controls';
import type { BrandInUse, LibraryPart } from './Library';
import type { PhotoSource } from './StockPhotos';

const Library = lazy(() => import('./Library').then((m) => ({ default: m.Library })));
export type AssetsPart = 'components' | 'exports' | LibraryPart;
/** Shown while a part is still on its way. */
const WAIT: Record<LibraryPart, StringKey> = {
  templates: 'waitTemplates', text: 'waitText', elements: 'waitElements', icons: 'waitIcons', emoji: 'waitEmoji', photos: 'waitPhotos',
  people: 'waitPeople', textures: 'waitTextures', mockups: 'waitMockups', data: 'waitData', brand: 'waitBrand',
};
const PARTS = [['components', 'partComponents'], ['brand', 'partBrand'], ['templates', 'templates'], ['text', 'text'], ['elements', 'partElements'], ['icons', 'partIcons'], ['emoji', 'partEmoji'], ['photos', 'partPhotos'], ['people', 'partPeople'], ['textures', 'partTextures'], ['mockups', 'partMockups'], ['data', 'partData']] as const;

export interface SpaceRefImage {
  id: string;
  title: string;
  imageUrl?: string;
  swatches?: string[];
}

export interface SpaceRefNote {
  id: string;
  title: string;
  body: string;
}

export interface SpaceReferences {
  images: SpaceRefImage[];
  notes: SpaceRefNote[];
}

/** Visual Assets panel: this file's components, shared Space Component Library, and built-in Starter UI Kit. */
export function AssetsPanel({
  actions,
  spaceLibrary,
  onPublishLibrary,
  templates = [],
  onSaveTemplate,
  onRenameTemplate,
  onDeleteTemplate,
  onNotice,
  readOnly,
  part,
  onPart,
  brand,
  photos,
  exports: kept,
}: {
  exports?: ExportsApi;
  brand?: BrandInUse;
  photos?: PhotoSource;
  part: AssetsPart;
  onPart: (part: AssetsPart) => void;
  actions: Actions;
  spaceLibrary?: SpaceComponentLibrary | null;
  onPublishLibrary?: (lib: SpaceComponentLibrary) => Promise<SpaceComponentLibrary | null>;
  templates?: DesignTemplate[];
  onSaveTemplate?: (frameId: string) => Promise<void>;
  onRenameTemplate?: (id: string, name: string) => Promise<void>;
  onDeleteTemplate?: (id: string) => Promise<void>;
  onNotice?: (message: string) => void;
  readOnly?: boolean;
}) {
  const say = useSay();
  const [lang] = useLanguage();
  const doc = useStore(actions.editor.store, (s) => s.doc);
  const selection = useStore(actions.editor.store, (s) => s.selection);
  const nodes = doc.nodes;
  const [query, setQuery] = useKept(actions, 'assets-query', '');
  const [publishing, setPublishing] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [renamingTpl, setRenamingTpl] = useState<string | null>(null);
  const selectedFrameId = selection.length === 1 && nodes[selection[0]]?.type === 'frame' ? selection[0] : null;

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    return Object.values(nodes)
      .filter((n) => (n.variantSet ? childrenOf(nodes, n.id).length > 0 : n.component && !nodes[n.parentId]?.variantSet))
      .filter((n) => !q || n.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [nodes, q]);

  const libItems = useMemo(
    () => (spaceLibrary?.items ?? []).filter((it) => !q || it.name.toLowerCase().includes(q)),
    [spaceLibrary, q],
  );

  const starterItems = useMemo(
    () => STARTER_KIT_ITEMS.filter((it) => !q || `${it.name} ${say(KIT_NAMES[it.id])} ${it.category}`.toLowerCase().includes(q)),
    [q],
  );

  const filteredTemplates = useMemo(
    () => templates.filter((t) => !q || t.name.toLowerCase().includes(q)),
    [templates, q],
  );

  const handleInsertTemplate = (tpl: DesignTemplate) => {
    if (readOnly) return;
    const { doc: { nodes: all } } = actions.editor.state;
    const room = all[actions.spot().parentId];
    // A whole screen is a frame of its own; something smaller goes into the selected frame.
    if (room && tpl.width <= room.width && tpl.height <= room.height && (tpl.width < room.width || tpl.height < room.height)) actions.placeIn(tpl, (e, parentId, x, y) => insertTemplate(e, tpl, parentId, x, y));
    else actions.placeFrame(tpl.width, tpl.height, (e, parentId, x, y) => insertTemplate(e, tpl, parentId, x, y));
    focusCanvas();
  };

  const handleSaveSelectedTemplate = async () => {
    if (!selectedFrameId || !onSaveTemplate || savingTpl || readOnly) return;
    setSavingTpl(true);
    try {
      await onSaveTemplate(selectedFrameId);
    } finally {
      setSavingTpl(false);
    }
  };

  const handlePublish = async () => {
    if (!onPublishLibrary || publishing || readOnly) return;
    const lib = { ...extractSpaceLibrary(doc, (spaceLibrary?.version ?? 0) + 1), ...(spaceLibrary?.brand ? { brand: spaceLibrary.brand } : {}) };
    if (!lib.items.length) return;
    setPublishing(true);
    try {
      const saved = await onPublishLibrary(lib);
      if (saved) onNotice?.(say('libraryPublished', { count: saved.items.length }));
    } catch {
      onNotice?.(say('libraryFailed'));
    } finally {
      setPublishing(false);
    }
  };

  const handleInsertLib = (entry: LibraryComponentEntry) => {
    if (readOnly) return;
    actions.placeIn(entry, (e, parentId, x, y) => insertLibraryComponent(e, entry, spaceLibrary?.version ?? 1, parentId, x, y));
    focusCanvas();
  };

  const handleInsertStarter = (kitId: StarterKitId) => {
    if (readOnly) return;
    actions.placeKit(kitId, lang);
    focusCanvas();
  };

  return (
    <div className="de-assets">
      <div className="de-assets__search">
        <div className="de-pills" role="group" aria-label={say('categories')}>
          {[...PARTS, ...(kept ? [['exports', 'savedExports'] as const] : [])].map(([id, key]) => <button key={id} type="button" aria-pressed={part === id} onClick={() => onPart(id)}>{say(key)}</button>)}
        </div>
        {part !== 'people' && part !== 'exports' && <input
          className="de-hex"
          type="search"
          aria-label={say(part === 'icons' ? 'searchIcons' : part === 'photos' ? 'searchPhotos' : 'searchAssets')}
          placeholder={say(part === 'icons' ? 'searchIcons' : part === 'photos' ? 'searchPhotos' : 'searchAssets')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />}
        {part === 'components' && onPublishLibrary && items.length > 0 && !readOnly && (
          <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={publishing} onClick={() => void handlePublish()}>
            <CloudUpload size={13} />
            <span>{say('publishLibrary')}</span>
          </button>
        )}
      </div>

      {part === 'exports' && kept && <SavedExports api={kept} onNotice={(text) => onNotice?.(text)} readOnly={readOnly} />}
      {part !== 'components' && part !== 'exports' && <Suspense fallback={<p className="de-hint de-library" role="status">{say(part === 'photos' && query.trim() ? 'searchingPhotos' : WAIT[part])}</p>}><Library part={part} query={query} onQuery={setQuery} actions={actions} brand={brand} photos={photos} onNotice={onNotice} readOnly={readOnly} /></Suspense>}
      {part === 'components' && <Section title={say('fileComponents')}>
        {items.length === 0 ? (
          <p className="de-hint">{say('noAssetsHint')}</p>
        ) : (
          <ul className="de-assets__grid de-assets__grid--inline">
            {items.map((n) => {
              const kids = n.variantSet ? childrenOf(nodes, n.id) : [];
              const targetId = n.variantSet ? kids[0].id : n.id;
              const sample = nodes[targetId];
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    className="de-asset-card"
                    disabled={readOnly}
                    title={say('insertComponent', { name: n.name })}
                    onClick={() => { actions.insertInstance(targetId); focusCanvas(); }}
                  >
                    <span className="de-asset-card__icon"><Component size={15} /></span>
                    <strong className="de-asset-card__name">{shownName(n.name)}</strong>
                    <small className="de-asset-card__meta">
                      {n.variantSet ? say('variantsCount', { count: kids.length }) : `${Math.round(sample.width)} × ${Math.round(sample.height)}`}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Section>}

      {part === 'components' && <Section title={say('spaceLibrary')}>
        {libItems.length === 0 ? (
          <p className="de-hint">{say('libraryEmpty')}</p>
        ) : (
          <ul className="de-assets__grid de-assets__grid--inline">
            {libItems.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="de-asset-card"
                  disabled={readOnly}
                  title={say('insertComponent', { name: entry.name })}
                  onClick={() => handleInsertLib(entry)}
                >
                  <span className="de-asset-card__icon"><Layers size={15} /></span>
                  <strong className="de-asset-card__name">{entry.name}</strong>
                  <small className="de-asset-card__meta">
                    {entry.isVariantSet ? say('variantsCount', { count: entry.variantCount }) : `${entry.width} × ${entry.height}`}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>}

      {(part === 'components' || part === 'templates') && <Section title={say('myTemplates')}>
        {onSaveTemplate && selectedFrameId && !readOnly && (
          <button type="button" className="btn btn--secondary btn--sm btn--full" style={{ marginBottom: 6 }} disabled={savingTpl} onClick={() => void handleSaveSelectedTemplate()}>
            <BookmarkPlus size={13} />
            <span>{say('saveAsTemplate')}</span>
          </button>
        )}
        {filteredTemplates.length === 0 ? (
          <p className="de-hint">{say('templateEmpty')}</p>
        ) : (
          <ul className="de-assets__grid de-assets__grid--inline">
            {filteredTemplates.map((tpl) => (
              <li key={tpl.id} className="de-tpl-item">
                <button
                  type="button"
                  className="de-asset-card"
                  disabled={readOnly}
                  title={say('insertTemplate', { name: tpl.name })}
                  onClick={() => handleInsertTemplate(tpl)}
                >
                  <span className="de-asset-card__icon">
                    {tpl.preview ? <img src={tpl.preview} alt="" className="de-tpl-thumb" /> : <LayoutTemplate size={15} />}
                  </span>
                  {renamingTpl === tpl.id ? (
                    <EditableName
                      value={tpl.name}
                      label={say('renameTemplate')}
                      editing
                      onEditing={(on) => { if (!on) setRenamingTpl(null); }}
                      onSave={(name) => { void onRenameTemplate?.(tpl.id, name); }}
                    />
                  ) : (
                    <strong className="de-asset-card__name">{tpl.name}</strong>
                  )}
                  <small className="de-asset-card__meta">{tpl.width} × {tpl.height}</small>
                </button>
                {!readOnly && (onRenameTemplate || onDeleteTemplate) && (
                  <div className="de-tpl-item__actions">
                    {onRenameTemplate && (
                      <IconButton label={say('renameTemplate')} onClick={() => setRenamingTpl(tpl.id)}><Pencil size={12} /></IconButton>
                    )}
                    {onDeleteTemplate && (
                      <IconButton label={say('deleteTemplate')} onClick={() => void onDeleteTemplate(tpl.id)}><Trash2 size={12} /></IconButton>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>}

      {part === 'components' && <Section title={say('starterKit')}>
        <ul className="de-assets__grid de-assets__grid--inline">
          {starterItems.map((kit) => (
            <li key={kit.id}>
              <button
                type="button"
                className="de-asset-card"
                disabled={readOnly}
                onClick={() => handleInsertStarter(kit.id)}
              >
                <span className="de-asset-card__icon de-asset-card__icon--accent"><Sparkles size={14} /></span>
                <strong className="de-asset-card__name">{say(KIT_NAMES[kit.id])}</strong>
                <small className="de-asset-card__meta">{kitSize(kit.sizeLabel, say)}</small>
              </button>
            </li>
          ))}
        </ul>
      </Section>}
    </div>
  );
}

/** Space References panel (Phase 4.01-4.03): insert Moodboard images, 1-click import palettes, and drop Notes text. */
export function RefsPanel({
  actions,
  refs,
  onInsertUrlImage,
  onNotice,
  readOnly,
}: {
  actions: Actions;
  refs?: SpaceReferences;
  onInsertUrlImage: (url: string, title: string) => Promise<void>;
  onNotice: (message: string) => void;
  readOnly?: boolean;
}) {
  const say = useSay();
  const [busyId, setBusyId] = useState<string | null>(null);
  const images = refs?.images ?? [];
  const notes = refs?.notes ?? [];

  if (!images.length && !notes.length) {
    return (
      <div className="de-refs">
        <p className="de-hint de-tokens__empty">{say('refsEmpty')}</p>
      </div>
    );
  }

  const handleImportPalette = (img: SpaceRefImage) => {
    if (!img.swatches?.length || readOnly) return;
    let added = 0;
    actions.editor.edit((e) => {
      added = importPaletteColors(e, img.swatches!, img.title.slice(0, 18) || say('paletteName')).length;
    });
    onNotice(added > 0 ? say('paletteImported', { count: added }) : say('paletteNoNew'));
  };

  const handleInsertImage = async (img: SpaceRefImage) => {
    if (!img.imageUrl || busyId || readOnly) return;
    setBusyId(img.id);
    try {
      await onInsertUrlImage(img.imageUrl, img.title || 'Moodboard');
      focusCanvas();
    } catch {
      onNotice(say('refImageFailed'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="de-refs">
      {images.length > 0 && (
        <Section title={say('refsImages')}>
          <ul className="de-refs__list">
            {images.map((img) => (
              <li key={img.id} className="de-ref-card">
                {img.imageUrl ? (
                  <button
                    type="button"
                    className="de-ref-card__thumb"
                    disabled={readOnly || busyId === img.id}
                    title={say('insertImage')}
                    onClick={() => void handleInsertImage(img)}
                  >
                    <img src={img.imageUrl} alt={img.title || ''} loading="lazy" />
                    <span className="de-ref-card__overlay"><Plus size={14} />{say('insertImage')}</span>
                  </button>
                ) : (
                  <div className="de-ref-card__title"><ImageIcon size={13} /><span>{img.title || say('paletteName')}</span></div>
                )}
                {img.swatches && img.swatches.length > 0 && (
                  <div className="de-ref-palette">
                    <div className="de-ref-palette__dots">
                      {img.swatches.slice(0, 6).map((hex) => (
                        <span key={hex} className="de-ref-dot" style={{ background: hex }} title={hex} />
                      ))}
                    </div>
                    <button
                      type="button"
                      className="de-link"
                      disabled={readOnly}
                      onClick={() => handleImportPalette(img)}
                    >
                      <Palette size={11} /> {say('importPalette')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {notes.length > 0 && (
        <Section title={say('refsNotes')}>
          <ul className="de-refs__notes">
            {notes.slice(0, 24).map((note) => {
              const snippet = (note.body || '').replace(/\s+/g, ' ').trim();
              const label = note.title || snippet.slice(0, 48) || 'Note';
              const textToInsert = note.title && snippet ? `${note.title}\n${snippet.slice(0, 240)}` : (note.title || snippet.slice(0, 240));
              return (
                <li key={note.id}>
                  <button
                    type="button"
                    className="de-ref-note"
                    disabled={readOnly}
                    title={say('insertNoteText')}
                    onClick={() => { actions.pasteText(textToInsert); focusCanvas(); }}
                  >
                    <FileText size={13} aria-hidden="true" />
                    <div>
                      <strong>{label}</strong>
                      {snippet && <span>{snippet.slice(0, 90)}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </div>
  );
}
