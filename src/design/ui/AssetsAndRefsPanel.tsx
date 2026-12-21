import React, { useMemo, useState } from 'react';
import { Component, FileText, Image as ImageIcon, Palette, Plus } from 'lucide-react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import { childrenOf } from '../model/document';
import { importPaletteColors } from '../model/styles';
import { useSay } from '../strings';
import { focusCanvas, Section } from './controls';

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

/** Visual Assets panel showing components & variant sets in the current file. */
export function AssetsPanel({ actions, readOnly }: { actions: Actions; readOnly?: boolean }) {
  const say = useSay();
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(nodes)
      .filter((n) => (n.variantSet ? childrenOf(nodes, n.id).length > 0 : n.component && !nodes[n.parentId]?.variantSet))
      .filter((n) => !q || n.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [nodes, query]);

  return (
    <div className="de-assets">
      <div className="de-assets__search">
        <input
          className="de-hex"
          type="search"
          aria-label={say('searchAssets')}
          placeholder={say('searchAssets')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {items.length === 0 ? (
        <p className="de-hint de-tokens__empty">{say('noAssetsHint')}</p>
      ) : (
        <ul className="de-assets__grid">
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
                  <span className="de-asset-card__icon"><Component size={16} /></span>
                  <strong className="de-asset-card__name">{n.name}</strong>
                  <small className="de-asset-card__meta">
                    {n.variantSet ? say('variantsCount', { count: kids.length }) : `${Math.round(sample.width)} × ${Math.round(sample.height)}`}
                  </small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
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
      added = importPaletteColors(e, img.swatches!, img.title.slice(0, 18) || 'Palette').length;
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
                  <div className="de-ref-card__title"><ImageIcon size={13} /><span>{img.title || 'Palette'}</span></div>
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
