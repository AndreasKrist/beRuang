import React, { lazy, Suspense, useMemo, useState } from 'react';
import { Check, CloudUpload, Copy, Download, Link2, Minus, Palette, Plus, RefreshCw } from 'lucide-react';
import { useStore } from 'zustand';
import type { Actions } from '../actions';
import type { SpaceTokensSnapshot } from '../files';
import { newId } from '../model/document';
import {
  addBooleanToken, addColor, addMode, addNumberToken, addShadowToken, booleanIn, booleanTokens, colorAliasIn, colorIn,
  firstMode, numberTokens, patchBooleanToken, patchColor, patchNumberToken, patchShadowToken, patchTextStyle,
  removeBooleanToken, removeColor, removeMode, removeNumberToken, removeShadowToken, removeTextStyle, renameMode,
  resolveBooleanToken, resolveColor, resolveNumberToken, resolveShadowToken, shadowTokens, sorted, syncSpaceTokens,
  wouldCreateBooleanCycle, wouldCreateColorCycle, wouldCreateNumberCycle, wouldCreateShadowCycle,
} from '../model/styles';
import { effectsToBoxShadow, exportCssVariables, exportTailwindV4, exportTokensJson } from '../model/tokenExport';
import type { DesignStyles } from '../model/types';
import { useSay, shownName } from '../strings';
import { EditableName, IconButton, Menu, NumberField, Popover, Section } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';

const ColorIdeas = lazy(() => import('./ColorIdeas'));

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
  const [ideas, setIdeas] = useState(false);

  const q = query.trim().toLowerCase();
  const modes = sorted(styles.modes);
  const baseMode = firstMode(styles);
  const allColors = useMemo(() => sorted(styles.colors), [styles.colors]);
  const colors = useMemo(() => allColors.filter((c) => !q || c.name.toLowerCase().includes(q)), [allColors, q]);
  const texts = useMemo(() => sorted(styles.texts).filter((t) => !q || t.name.toLowerCase().includes(q) || t.look.fontFamily.toLowerCase().includes(q)), [styles.texts, q]);
  const allSpacings = useMemo(() => numberTokens(styles, 'spacing'), [styles]);
  const spacings = useMemo(() => allSpacings.filter((t) => !q || t.name.toLowerCase().includes(q)), [allSpacings, q]);
  const allRadii = useMemo(() => numberTokens(styles, 'radius'), [styles]);
  const radii = useMemo(() => allRadii.filter((t) => !q || t.name.toLowerCase().includes(q)), [allRadii, q]);
  const allShadows = useMemo(() => shadowTokens(styles), [styles]);
  const shadows = useMemo(() => allShadows.filter((t) => !q || t.name.toLowerCase().includes(q)), [allShadows, q]);
  const allBooleans = useMemo(() => booleanTokens(styles), [styles]);
  const booleans = useMemo(() => allBooleans.filter((t) => !q || t.name.toLowerCase().includes(q)), [allBooleans, q]);

  const hasSpaceUpdate = Boolean(spaceTokens && spaceTokens.revision > syncedRev);
  const totalCount =
    allColors.length + Object.keys(styles.texts).length + Object.keys(styles.numbers ?? {}).length + allShadows.length + allBooleans.length;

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
      ? <span className="de-name" title={shownName(value)}>{shownName(value)}</span>
      : <EditableName value={shownName(value)} label={say('rename')} editing={renaming === id} onEditing={(on) => setRenaming(on ? id : null)} onSave={save} />
  );

  const currentColor = openColor && styles.colors[openColor.id];
  const currentColorAlias = openColor && currentColor ? colorAliasIn(styles, currentColor, openColor.mode) : undefined;
  const currentColorResolved = openColor && currentColor ? resolveColor(styles, currentColor, openColor.mode) : null;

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
          {!readOnly && <button type="button" className="btn btn--secondary btn--sm" aria-expanded={ideas} onClick={() => setIdeas((o) => !o)}><Palette size={13} /><span>{say('palIdeas')}</span></button>}
        </div>
        {ideas && !readOnly && <Suspense fallback={null}><ColorIdeas actions={actions} onNotice={onNotice} /></Suspense>}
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
        {colors.map((c) => {
          const baseRes = resolveColor(styles, c, baseMode);
          const isAlias = Boolean(baseRes.directAliasId);
          return (
            <div key={c.id} className="de-style-row" data-modes={modes.length > 1 || undefined}>
              {modes.map((m) => {
                const res = resolveColor(styles, c, m.id);
                const tip = res.directAliasId
                  ? `${c.name}, ${shownName(m.name)} → ${res.primitive.name} (${res.value})`
                  : `${c.name}, ${shownName(m.name)}: ${res.value}`;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`de-chip${res.directAliasId ? ' is-alias' : ''}`}
                    aria-label={`${c.name}, ${shownName(m.name)}`}
                    title={tip}
                    aria-expanded={openColor?.id === c.id && openColor.mode === m.id}
                    style={{ background: res.value }}
                    disabled={readOnly}
                    onClick={(e) => setOpenColor(openColor?.id === c.id && openColor.mode === m.id ? null : { id: c.id, mode: m.id, anchor: e.currentTarget })}
                  />
                );
              })}
              <div className="de-token-name-stack">
                {editable(c.id, c.name, (next) => editor.edit((e) => { patchColor(e, c.id, { name: next }); }))}
                {isAlias && (
                  <span className="de-token-alias-badge" title={say('tokenResolvesTo', { name: baseRes.primitive.name })}>
                    <Link2 size={10} aria-hidden="true" />
                    <span>{baseRes.primitive.name}</span>
                  </span>
                )}
              </div>
              {!readOnly && (
                <IconButton label={say('removeNamed', { name: c.name })} onClick={() => { setOpenColor(null); editor.edit((e) => removeColor(e, c.id)); }}>
                  <Minus size={14} />
                </IconButton>
              )}
            </div>
          );
        })}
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
        {spacings.map((t) => {
          const res = resolveNumberToken(styles, t);
          const aliasOptions = allSpacings.filter((cand) => !wouldCreateNumberCycle(styles, t.id, cand.id));
          return (
            <div key={t.id} className="de-token-num-block">
              <div className="de-token-num-row">
                <div className="de-token-name-stack">
                  {editable(t.id, t.name, (next) => editor.edit((e) => { patchNumberToken(e, t.id, { name: next }); }))}
                  {res.directAliasId && (
                    <span className="de-token-alias-badge" title={say('tokenResolvesTo', { name: res.primitive.name })}>
                      <Link2 size={10} aria-hidden="true" />
                      <span>{res.primitive.name} ({res.value}px)</span>
                    </span>
                  )}
                </div>
                <NumberField
                  label={t.name}
                  icon="px"
                  min={0}
                  max={2000}
                  disabled={readOnly}
                  value={res.value}
                  mixedLabel=""
                  onChange={(value) => editor.edit((e) => { patchNumberToken(e, t.id, { value }); }, `tok:${t.id}`)}
                />
                {!readOnly && (
                  <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeNumberToken(e, t.id))}>
                    <Minus size={14} />
                  </IconButton>
                )}
              </div>
              {!readOnly && aliasOptions.length > 0 && (
                <select
                  className="de-token-alias-select"
                  aria-label={`${say('tokenAlias')} ${t.name}`}
                  value={t.aliasOf ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    let ok = true;
                    editor.edit((ed) => { ok = patchNumberToken(ed, t.id, { aliasOf: val || null }); });
                    if (!ok) onNotice(say('tokenCycleBlocked'));
                  }}
                >
                  <option value="">{say('tokenDirectValue')}</option>
                  {aliasOptions.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      → {cand.name} ({resolveNumberToken(styles, cand).value}px)
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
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
        {radii.map((t) => {
          const res = resolveNumberToken(styles, t);
          const aliasOptions = allRadii.filter((cand) => !wouldCreateNumberCycle(styles, t.id, cand.id));
          return (
            <div key={t.id} className="de-token-num-block">
              <div className="de-token-num-row">
                <div className="de-token-name-stack">
                  {editable(t.id, t.name, (next) => editor.edit((e) => { patchNumberToken(e, t.id, { name: next }); }))}
                  {res.directAliasId && (
                    <span className="de-token-alias-badge" title={say('tokenResolvesTo', { name: res.primitive.name })}>
                      <Link2 size={10} aria-hidden="true" />
                      <span>{res.primitive.name} ({res.value}px)</span>
                    </span>
                  )}
                </div>
                <NumberField
                  label={t.name}
                  icon="px"
                  min={0}
                  max={999}
                  disabled={readOnly}
                  value={res.value}
                  mixedLabel=""
                  onChange={(value) => editor.edit((e) => { patchNumberToken(e, t.id, { value }); }, `tok:${t.id}`)}
                />
                {!readOnly && (
                  <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeNumberToken(e, t.id))}>
                    <Minus size={14} />
                  </IconButton>
                )}
              </div>
              {!readOnly && aliasOptions.length > 0 && (
                <select
                  className="de-token-alias-select"
                  aria-label={`${say('tokenAlias')} ${t.name}`}
                  value={t.aliasOf ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    let ok = true;
                    editor.edit((ed) => { ok = patchNumberToken(ed, t.id, { aliasOf: val || null }); });
                    if (!ok) onNotice(say('tokenCycleBlocked'));
                  }}
                >
                  <option value="">{say('tokenDirectValue')}</option>
                  {aliasOptions.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      → {cand.name} ({resolveNumberToken(styles, cand).value}px)
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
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
        {shadows.map((t) => {
          const res = resolveShadowToken(styles, t);
          const aliasOptions = allShadows.filter((cand) => !wouldCreateShadowCycle(styles, t.id, cand.id));
          return (
            <div key={t.id} className="de-token-num-block">
              <div className="de-style-row">
                <span className="de-shadow-chip" style={{ boxShadow: effectsToBoxShadow(res.effects) || 'none' }} aria-hidden="true" />
                <div className="de-token-name-stack">
                  {editable(t.id, t.name, (next) => editor.edit((e) => { patchShadowToken(e, t.id, { name: next }); }))}
                  {res.directAliasId && (
                    <span className="de-token-alias-badge" title={say('tokenResolvesTo', { name: res.primitive.name })}>
                      <Link2 size={10} aria-hidden="true" />
                      <span>{res.primitive.name}</span>
                    </span>
                  )}
                </div>
                <small title={effectsToBoxShadow(res.effects)}>{res.effects.length} fx</small>
                {!readOnly && (
                  <IconButton label={say('removeNamed', { name: t.name })} onClick={() => editor.edit((e) => removeShadowToken(e, t.id))}>
                    <Minus size={14} />
                  </IconButton>
                )}
              </div>
              {!readOnly && aliasOptions.length > 0 && (
                <select
                  className="de-token-alias-select"
                  aria-label={`${say('tokenAlias')} ${t.name}`}
                  value={t.aliasOf ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    let ok = true;
                    editor.edit((ed) => { ok = patchShadowToken(ed, t.id, { aliasOf: val || null }); });
                    if (!ok) onNotice(say('tokenCycleBlocked'));
                  }}
                >
                  <option value="">{say('tokenDirectValue')}</option>
                  {aliasOptions.map((cand) => (
                    <option key={cand.id} value={cand.id}>→ {cand.name}</option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
      </Section>

      <Section
        title={say('booleanTokens')}
        action={!readOnly && (
          <IconButton label={say('addBooleanToken')} onClick={() => {
            let id = '';
            editor.edit((e) => { id = addBooleanToken(e, fresh('show', booleanTokens(e.styles).map((b) => b.name)), true); });
            setRenaming(id);
          }}><Plus size={15} /></IconButton>
        )}
      >
        {booleans.map((b) => {
          const baseRes = resolveBooleanToken(styles, b, baseMode);
          const aliasOptions = allBooleans.filter((cand) => !wouldCreateBooleanCycle(styles, b.id, cand.id, baseMode));
          return (
            <div key={b.id} className="de-token-num-block">
              <div className="de-style-row">
                <div className="de-token-name-stack">
                  {editable(b.id, b.name, (next) => editor.edit((e) => { patchBooleanToken(e, b.id, { name: next }); }))}
                  {baseRes.directAliasId && (
                    <span className="de-token-alias-badge" title={say('tokenResolvesTo', { name: baseRes.primitive.name })}>
                      <Link2 size={10} aria-hidden="true" />
                      <span>{baseRes.primitive.name}</span>
                    </span>
                  )}
                </div>
                <div className="de-bool-modes">
                  {modes.map((m) => {
                    const on = booleanIn(styles, b, m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`de-bool-toggle${on ? ' is-on' : ''}`}
                        disabled={readOnly}
                        aria-pressed={on}
                        title={`${b.name}, ${shownName(m.name)}: ${on ? say('boolOn') : say('boolOff')}`}
                        onClick={() => editor.edit((e) => { patchBooleanToken(e, b.id, { mode: m.id, value: !on }); })}
                      >
                        {modes.length > 1 ? `${shownName(m.name).slice(0, 1)}: ` : ''}{on ? say('boolOn') : say('boolOff')}
                      </button>
                    );
                  })}
                </div>
                {!readOnly && (
                  <IconButton label={say('removeNamed', { name: b.name })} onClick={() => editor.edit((e) => removeBooleanToken(e, b.id))}>
                    <Minus size={14} />
                  </IconButton>
                )}
              </div>
              {!readOnly && aliasOptions.length > 0 && (
                <select
                  className="de-token-alias-select"
                  aria-label={`${say('tokenAlias')} ${b.name}`}
                  value={b.aliases?.[baseMode] ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    let ok = true;
                    editor.edit((ed) => { ok = patchBooleanToken(ed, b.id, { mode: baseMode, alias: val || null }); });
                    if (!ok) onNotice(say('tokenCycleBlocked'));
                  }}
                >
                  <option value="">{say('tokenDirectValue')}</option>
                  {aliasOptions.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      → {cand.name} ({booleanIn(styles, cand, baseMode) ? say('boolOn') : say('boolOff')})
                    </option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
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
          {allColors.length > 1 && (
            <div className="de-color-alias-bar">
              <label className="de-color-alias-bar__label" htmlFor="de-color-alias-sel">{say('tokenAlias')}</label>
              <select
                id="de-color-alias-sel"
                className="de-token-alias-select"
                value={currentColorAlias ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  let ok = true;
                  editor.edit((ed) => { ok = patchColor(ed, openColor.id, { mode: openColor.mode, alias: val || null }); });
                  if (!ok) onNotice(say('tokenCycleBlocked'));
                }}
              >
                <option value="">{say('tokenDirectValue')}</option>
                {allColors
                  .filter((cand) => !wouldCreateColorCycle(styles, openColor.id, cand.id, openColor.mode))
                  .map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      → {cand.name} ({colorIn(styles, cand, openColor.mode)})
                    </option>
                  ))}
              </select>
              {currentColorResolved?.directAliasId && (
                <small className="de-color-alias-bar__hint">
                  {say('tokenResolvesTo', { name: `${currentColorResolved.primitive.name} (${currentColorResolved.value})` })}
                </small>
              )}
            </div>
          )}
          <ColorArea
            key={`${openColor.id}${openColor.mode}`}
            color={colorIn(styles, currentColor, openColor.mode)}
            opacity={1}
            used={used}
            solidOnly
            onChange={(value) => editor.edit((e) => { patchColor(e, openColor.id, { mode: openColor.mode, value }); }, `style:${openColor.id}${openColor.mode}`)}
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
