import React, { useMemo, useState } from 'react';
import { Check, CloudUpload, Copy, Download, Minus, Plus, RefreshCw } from 'lucide-react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import type { SpaceTokensSnapshot } from '../files';
import { newId } from '../model/document';
import {
  addColor, addMode, addNumberToken, addShadowToken, colorIn, numberTokens, patchColor, patchNumberToken, patchShadowToken, patchTextStyle,
  removeColor, removeMode, removeNumberToken, removeShadowToken, removeTextStyle, renameMode, shadowTokens, sorted, syncSpaceTokens,
} from '../model/styles';
import { effectsToBoxShadow, exportCssVariables, exportTailwindV4, exportTokensJson } from '../model/tokenExport';
import type { DesignStyles } from '../model/types';
import { useSay } from '../strings';
import { EditableName, IconButton, Menu, NumberField, Popover, Section } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';

interface Props {
  actions: Actions;
  spaceTokens: SpaceTokensSnapshot | null;
  onSaveSpaceTokens?: (styles: DesignStyles) => Promise<SpaceTokensSnapshot | null>;
  onNotice: (message: string) => void;
  readOnly?: boolean;
}

const fresh = (base: string, taken: string[]): string => {
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return name;
};

type ExportTab = 'css' | 'tailwind' | 'json';

export function TokensPanel({ actions, spaceTokens, onSaveSpaceTokens, onNotice, readOnly }: Props) {
  const say = useSay();
  const { editor } = actions;
  const styles = useStore(editor.store, (s) => s.doc.styles);
  const syncedRev = useStore(editor.store, (s) => s.doc.spaceTokensRevision ?? 0);
  const used = useUsedColors(editor);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [openColor, setOpenColor] = useState<{ id: string; mode: string; anchor: HTMLElement } | null>(null);
  const [modeMenu, setModeMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [exportTab, setExportTab] = useState<ExportTab>('css');
  const [exportOpen, setExportOpen] = useState(false);
  const [savingSpace, setSavingSpace] = useState(false);
  const [copied, setCopied] = useState(false);

  const q = query.trim().toLowerCase();
  const modes = sorted(styles.modes);
  const colors = useMemo(() => sorted(styles.colors).filter((c) => !q || c.name.toLowerCase().includes(q)), [styles.colors, q]);
  const texts = useMemo(() => sorted(styles.texts).filter((t) => !q || t.name.toLowerCase().includes(q) || t.look.fontFamily.toLowerCase().includes(q)), [styles.texts, q]);
  const spacings = useMemo(() => numberTokens(styles, 'spacing').filter((t) => !q || t.name.toLowerCase().includes(q)), [styles, q]);
  const radii = useMemo(() => numberTokens(styles, 'radius').filter((t) => !q || t.name.toLowerCase().includes(q)), [styles, q]);
  const shadows = useMemo(() => shadowTokens(styles).filter((t) => !q || t.name.toLowerCase().includes(q)), [styles, q]);

  const hasSpaceUpdate = Boolean(spaceTokens && spaceTokens.revision > syncedRev);
  const totalCount = Object.keys(styles.colors).length + Object.keys(styles.texts).length + Object.keys(styles.numbers ?? {}).length + Object.keys(styles.shadows ?? {}).length;

  const exportText = useMemo(() => {
    if (!exportOpen) return '';
    if (exportTab === 'tailwind') return exportTailwindV4(styles);
    if (exportTab === 'json') return exportTokensJson(styles);
    return exportCssVariables(styles);
  }, [exportOpen, exportTab, styles]);

  const handleSaveToSpace = async () => {
    if (!onSaveSpaceTokens || savingSpace || readOnly) return;
    setSavingSpace(true);
    try {
      const snap = await onSaveSpaceTokens(editor.state.doc.styles);
      if (snap) {
        editor.edit((e) => { e.spaceTokensRevision = snap.revision; }, 'space-rev');
        onNotice(say('spaceTokensSaved'));
      }
    } catch {
      onNotice(say('spaceTokensFailed'));
    } finally {
      setSavingSpace(false);
    }
  };

  const handlePullSpace = () => {
    if (!spaceTokens || readOnly) return;
    editor.edit((e) => syncSpaceTokens(e, spaceTokens.styles, spaceTokens.revision));
    onNotice(say('spaceTokensSynced'));
  };

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportText);
      setCopied(true);
      onNotice(say('copied'));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotice(say('copyFailed'));
    }
  };

  const handleDownloadExport = () => {
    const ext = exportTab === 'json' ? 'json' : 'css';
    const name = exportTab === 'tailwind' ? 'beruang-theme.css' : `beruang-tokens.${ext}`;
    const blob = new Blob([exportText], { type: exportTab === 'json' ? 'application/json' : 'text/css' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const editable = (id: string, value: string, save: (next: string) => void) => (
    readOnly
      ? <span className="de-name" title={value}>{value}</span>
      : <EditableName value={value} label={say('rename')} editing={renaming === id} onEditing={(on) => setRenaming(on ? id : null)} onSave={save} />
  );

  const currentColor = openColor && styles.colors[openColor.id];

  return (
    <div className="de-tokens">
      <div className="de-tokens__top">
        <input
          className="de-hex"
          type="search"
          aria-label={say('searchTokens')}
          placeholder={say('searchTokens')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {hasSpaceUpdate && !readOnly && (
          <div className="de-space-banner" role="status">
            <span>{say('spaceTokensUpdated', { rev: spaceTokens!.revision })}</span>
            <button type="button" className="btn btn--primary btn--sm" onClick={handlePullSpace}>
              <RefreshCw size={12} />
              <span>{say('reviewUpdate')}</span>
            </button>
          </div>
        )}
        <div className="de-tokens__bar">
          {onSaveSpaceTokens && !readOnly && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={savingSpace}
              onClick={() => void handleSaveToSpace()}
            >
              <CloudUpload size={13} />
              <span>{say('promoteToSpace')}</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            aria-expanded={exportOpen}
            onClick={() => setExportOpen((o) => !o)}
          >
            <Download size={13} />
            <span>{say('exportTokens')}</span>
          </button>
        </div>
        {exportOpen && (
          <div className="de-token-export">
            <div className="de-tabs" role="tablist">
              {(['css', 'tailwind', 'json'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-pressed={exportTab === tab}
                  aria-selected={exportTab === tab}
                  onClick={() => setExportTab(tab)}
                >
                  {say(tab === 'css' ? 'exportCss' : tab === 'tailwind' ? 'exportTailwind' : 'exportJson')}
                </button>
              ))}
            </div>
            <pre className="de-code-box"><code>{exportText}</code></pre>
            <div className="de-grid">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => void handleCopyExport()}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{say('copyCode')}</span>
              </button>
              <button type="button" className="btn btn--secondary btn--sm" onClick={handleDownloadExport}>
                <Download size={13} />
                <span>{say('downloadFile')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {totalCount === 0 && !q && <p className="de-hint de-tokens__empty">{say('noTokensHint')}</p>}

      <Section
        title={say('colorStyles')}
        action={!readOnly && (
          <IconButton label={say('addColorStyle')} onClick={() => {
            let id = '';
            editor.edit((e) => { id = addColor(e, fresh(say('color'), sorted(e.styles.colors).map((c) => c.name)), '#2653F5'); });
            setRenaming(id);
          }}><Plus size={15} /></IconButton>
        )}
      >
        {colors.length > 0 && (
          <div className="de-modes">
            {modes.length > 1 && modes.map((m) => (
              <span key={m.id} onContextMenu={(e) => { if (readOnly) return; e.preventDefault(); setModeMenu({ x: e.clientX, y: e.clientY, id: m.id }); }}>
                {editable(m.id, m.name, (next) => editor.edit((e) => renameMode(e, m.id, next)))}
              </span>
            ))}
            {!readOnly && (
              <IconButton label={say('addMode')} disabled={modes.length >= 4} onClick={() => {
                let id = '';
                editor.edit((e) => { id = addMode(e, fresh(modes.length === 1 ? 'Dark' : say('mode'), modes.map((m) => m.name))); });
                setRenaming(id);
              }}><Plus size={13} /></IconButton>
            )}
          </div>
        )}
        {colors.map((c) => (
          <div key={c.id} className="de-style-row" data-modes={modes.length > 1 || undefined}>
            {modes.map((m) => (
              <button
                key={m.id}
                type="button"
                className="de-chip"
                aria-label={`${c.name}, ${m.name}`}
                title={`${c.name}, ${m.name}: ${colorIn(styles, c, m.id)}`}
                aria-expanded={openColor?.id === c.id && openColor.mode === m.id}
                style={{ background: colorIn(styles, c, m.id) }}
                disabled={readOnly}
                onClick={(e) => setOpenColor(openColor?.id === c.id && openColor.mode === m.id ? null : { id: c.id, mode: m.id, anchor: e.currentTarget })}
              />
            ))}
            {editable(c.id, c.name, (next) => editor.edit((e) => patchColor(e, c.id, { name: next })))}
            {!readOnly && (
              <IconButton label={say('removeNamed', { name: c.name })} onClick={() => { setOpenColor(null); editor.edit((e) => removeColor(e, c.id)); }}>
                <Minus size={14} />
              </IconButton>
            )}
          </div>
        ))}
      </Section>

      <Section
        title={say('spacingTokens')}
        action={!readOnly && (
          <IconButton label={say('addSpacingToken')} onClick={() => {
            let id = '';
            editor.edit((e) => { id = addNumberToken(e, fresh('space', numberTokens(e.styles, 'spacing').map((t) => t.name)), 'spacing', 16); });
            setRenaming(id);
          }}><Plus size={15} /></IconButton>
        )}
      >
        {spacings.map((t) => (
          <div key={t.id} className="de-token-num-row">
            {editable(t.id, t.name, (next) => editor.edit((e) => patchNumberToken(e, t.id, { name: next })))}
            <NumberField
              label={t.name}
              icon="px"
              min={0}
              max={2000}
              disabled={readOnly}
              value={t.value}
              mixedLabel=""
              onChange={(value) => editor.edit((e) => patchNumberToken(e, t.id, { value }), `tok:${t.id}`)}
            />
            {!readOnly && (
              <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeNumberToken(e, t.id))}>
                <Minus size={14} />
              </IconButton>
            )}
          </div>
        ))}
      </Section>

      <Section
        title={say('radiusTokens')}
        action={!readOnly && (
          <IconButton label={say('addRadiusToken')} onClick={() => {
            let id = '';
            editor.edit((e) => { id = addNumberToken(e, fresh('radius', numberTokens(e.styles, 'radius').map((t) => t.name)), 'radius', 12); });
            setRenaming(id);
          }}><Plus size={15} /></IconButton>
        )}
      >
        {radii.map((t) => (
          <div key={t.id} className="de-token-num-row">
            {editable(t.id, t.name, (next) => editor.edit((e) => patchNumberToken(e, t.id, { name: next })))}
            <NumberField
              label={t.name}
              icon="px"
              min={0}
              max={999}
              disabled={readOnly}
              value={t.value}
              mixedLabel=""
              onChange={(value) => editor.edit((e) => patchNumberToken(e, t.id, { value }), `tok:${t.id}`)}
            />
            {!readOnly && (
              <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeNumberToken(e, t.id))}>
                <Minus size={14} />
              </IconButton>
            )}
          </div>
        ))}
      </Section>

      <Section
        title={say('shadowTokens')}
        action={!readOnly && (
          <IconButton label={say('addShadowToken')} onClick={() => {
            let id = '';
            editor.edit((e) => {
              id = addShadowToken(e, fresh('card', shadowTokens(e.styles).map((t) => t.name)), [
                { id: newId(), type: 'drop-shadow', visible: true, color: '#16161A', opacity: 0.14, x: 0, y: 4, blur: 14 },
              ]);
            });
            setRenaming(id);
          }}><Plus size={15} /></IconButton>
        )}
      >
        {shadows.map((t) => (
          <div key={t.id} className="de-style-row">
            <span className="de-shadow-chip" style={{ boxShadow: effectsToBoxShadow(t.effects) || 'none' }} aria-hidden="true" />
            {editable(t.id, t.name, (next) => editor.edit((e) => patchShadowToken(e, t.id, { name: next })))}
            <small title={effectsToBoxShadow(t.effects)}>{t.effects.length} fx</small>
            {!readOnly && (
              <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeShadowToken(e, t.id))}>
                <Minus size={14} />
              </IconButton>
            )}
          </div>
        ))}
      </Section>

      {texts.length > 0 && (
        <Section title={say('textStyles')}>
          {texts.map((t) => (
            <div key={t.id} className="de-style-row">
              {editable(t.id, t.name, (next) => editor.edit((e) => patchTextStyle(e, t.id, { name: next })))}
              <small>{t.look.fontFamily} {t.look.fontSize}</small>
              {!readOnly && (
                <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeTextStyle(e, t.id))}>
                  <Minus size={14} />
                </IconButton>
              )}
            </div>
          ))}
        </Section>
      )}

      {openColor && currentColor && !readOnly && (
        <Popover anchor={openColor.anchor} label={currentColor.name} onClose={() => setOpenColor(null)}>
          <ColorArea
            key={`${openColor.id}${openColor.mode}`}
            color={colorIn(styles, currentColor, openColor.mode)}
            opacity={1}
            used={used}
            solidOnly
            onChange={(value) => editor.edit((e) => patchColor(e, openColor.id, { mode: openColor.mode, value }), `style:${openColor.id}${openColor.mode}`)}
          />
        </Popover>
      )}
      {modeMenu && !readOnly && (
        <Menu x={modeMenu.x} y={modeMenu.y} label={say('mode')} onClose={() => setModeMenu(null)} items={[
          { label: say('rename'), run: () => setRenaming(modeMenu.id) },
          { label: say('delete'), danger: true, disabled: modes.length < 2, run: () => editor.edit((e) => removeMode(e, modeMenu.id)) },
        ]} />
      )}
    </div>
  );
}
