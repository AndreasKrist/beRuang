import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ChevronDown, Circle, Download, Frame, Hand, Image as ImageIcon, Layers, Maximize2, Minus, MousePointer2, MoveRight, PenTool, Plus, Redo2, RotateCw, SlidersHorizontal, Square, Star, Triangle, Type, Undo2, X,
} from 'lucide-react';
import { useStore } from 'zustand';
import { Actions, layerName } from '../actions';
import { Editor, type Tool } from '../editorStore';
import { Engine, type ExportFormat } from '../engine/engine';
import { readSvg } from '../engine/svgImport';
import { drawPicture } from '../engine/picture';
import type { DesignDocument, DesignImage, Point } from '../model/types';
import { useSay, type StringKey } from '../strings';
import { EditableName, focusCanvas, IconButton, Menu, Section, SelectField, type MenuItem } from './controls';
import { DesignCanvas } from './DesignCanvas';
import { LayersPanel } from './LayersPanel';
import { PropertiesPanel } from './PropertiesPanel';
import { useShortcuts } from './useShortcuts';

export type SaveStatus = 'saved' | 'local' | 'saving' | 'offline' | 'failed' | 'too-large';

export interface DesignHost {
  /** Called on every change; the host decides when to write it. */
  onChange: (doc: DesignDocument) => void;
  onClose: () => void;
  /** Retries a failed or offline cloud save. */
  onRetry?: () => void;
  onNotice: (message: string) => void;
  loadImage: (image: DesignImage) => Promise<Blob | null>;
  /** Keeps a picked file and describes it, or null when it isn't a usable image. */
  addImage: (file: File) => Promise<DesignImage | null>;
  /** Puts a layer on the space's canvas. Left out where that isn't possible. */
  toCanvas?: (kind: 'live' | 'image', nodeId: string, name: string, picture: Blob, width: number, height: number) => Promise<void>;
  /** Hands the host a way to draw previews of the open design. */
  onReady?: (tools: { editor: Editor; engine: Engine }) => void;
}

interface Props { doc: DesignDocument; status: SaveStatus; host: DesignHost; focusNode?: string | null }

const TOOLBAR: { tool: Tool; icon: typeof Square; key: string; primary?: boolean }[] = [
  { tool: 'select', icon: MousePointer2, key: 'V', primary: true },
  { tool: 'hand', icon: Hand, key: 'H', primary: true },
  { tool: 'frame', icon: Frame, key: 'F', primary: true },
  { tool: 'rectangle', icon: Square, key: 'R', primary: true },
  { tool: 'ellipse', icon: Circle, key: 'O' },
  { tool: 'polygon', icon: Triangle, key: '' },
  { tool: 'star', icon: Star, key: '' },
  { tool: 'line', icon: Minus, key: 'L' },
  { tool: 'arrow', icon: MoveRight, key: 'Shift+L' },
  { tool: 'pen', icon: PenTool, key: 'P' },
  { tool: 'text', icon: Type, key: 'T', primary: true },
];
const SECONDARY_TOOLS = TOOLBAR.filter((t) => !t.primary);

export function DesignEditor({ doc, status, host, focusNode }: Props) {
  const say = useSay();
  const [editor] = useState(() => new Editor(doc));
  const [actions] = useState(() => new Actions(editor));
  const [engine, setEngine] = useState<Engine | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [menu, setMenu] = useState<Point | null>(null);
  const [zoomMenu, setZoomMenu] = useState<Point | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [renamingFile, setRenamingFile] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<'layers' | 'props' | null>(null);
  const [moreToolsMenu, setMoreToolsMenu] = useState<Point | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const useImage = useRef<((imageId: string) => void) | null>(null);
  const hostRef = useRef(host);
  hostRef.current = host;

  const tool = useStore(editor.store, (s) => s.tool);
  const zoom = useStore(editor.store, (s) => s.camera.zoom);
  const hidden = useStore(editor.store, (s) => s.panelsHidden);
  const canUndo = useStore(editor.store, (s) => s.canUndo);
  const canRedo = useStore(editor.store, (s) => s.canRedo);
  const hasSelection = useStore(editor.store, (s) => s.selection.length > 0);
  const name = useStore(editor.store, (s) => s.doc.name);
  const canRetry = (status === 'failed' || status === 'offline') && !!host.onRetry;
  const secondaryActive = SECONDARY_TOOLS.some((t) => t.tool === tool);

  useEffect(() => {
    let made: Engine | null = null;
    let gone = false;
    setFailed(false);
    Engine.create(async (id) => {
      const image = editor.state.doc.images[id];
      return image ? hostRef.current.loadImage(image) : null;
    }).then((e) => {
      if (gone) { e.dispose(); return; }
      made = e;
      editor.measure = e.measureText;
      editor.combine = e.combine;
      editor.outline = (n) => e.outlineText(n);
      setEngine(e);
      hostRef.current.onReady?.({ editor, engine: e });
    }).catch(() => { if (!gone) setFailed(true); });
    return () => {
      gone = true;
      editor.measure = undefined;
      editor.combine = undefined;
      editor.outline = undefined;
      setEngine(null);
      made?.dispose();
    };
  }, [editor, attempt]);

  useEffect(() => {
    let last = editor.state.doc;
    return editor.store.subscribe((s) => {
      if (s.busy || s.doc === last) return;
      last = s.doc;
      hostRef.current.onChange(s.doc);
    });
  }, [editor]);

  useEffect(() => {
    if (engine && focusNode) editor.reveal(focusNode);
  }, [engine, focusNode, editor]);

  const addFiles = useCallback(async (files: File[], at?: Point) => {
    const images: DesignImage[] = [];
    for (const file of files) {
      if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
        const drawing = file.size < 5_000_000 ? readSvg(await file.text()) : null;
        if (drawing) actions.addDrawing(drawing, file.name.replace(/\.svg$/i, '').slice(0, 80) || 'SVG', at);
        else hostRef.current.onNotice(say('imageFailed', { name: file.name }));
        continue;
      }
      const image = await hostRef.current.addImage(file).catch(() => null);
      if (image) images.push(image);
      else hostRef.current.onNotice(say('imageFailed', { name: file.name }));
    }
    actions.addImages(images, at);
  }, [actions, say]);

  const pickImage = useCallback((use?: (imageId: string) => void) => {
    useImage.current = use ?? null;
    picker.current?.click();
  }, []);

  const outlineText = useCallback(() => {
    void actions.outlineText().catch(() => false).then((ok) => { if (!ok) hostRef.current.onNotice(say('outlineFailed')); });
  }, [actions, say]);

  const find = useCallback(() => {
    editor.set({ panelsHidden: false });
    setFinding(true);
  }, [editor]);

  const rename = useCallback(() => {
    const [id] = editor.state.selection;
    if (!id) return;
    editor.set({ panelsHidden: false });
    setRenaming(id);
  }, [editor]);

  const extra = useMemo(() => ({ pickImage: () => pickImage(), addFiles: (files: File[]) => void addFiles(files), rename, find, outlineText }), [pickImage, addFiles, rename, find, outlineText]);
  useShortcuts(actions, extra);

  const statusText = say(({
    saved: 'saved', local: 'savedHere', saving: 'saving', offline: 'savedOffline', failed: 'saveFailed', 'too-large': 'tooLarge',
  } as const)[status]);

  const copyOut = (cut: boolean) => {
    const text = actions.clipboardText();
    if (!text) return;
    void navigator.clipboard.writeText(text).then(() => { if (cut) actions.delete(); }, () => {});
  };
  const menuItems = (): MenuItem[] => {
    const none = !actions.has;
    const { canMake, canCombine, isMain, instances, changed, main } = actions.components;
    return [
      { label: say('copy'), keys: 'Ctrl+C', disabled: none, run: () => copyOut(false) },
      { label: say('cut'), keys: 'Ctrl+X', disabled: none, run: () => copyOut(true) },
      {
        label: say('paste'), keys: 'Ctrl+V', run: () => {
          // Reading the clipboard can be blocked by the browser; the shortcut always works.
          navigator.clipboard.readText().then((text) => {
            const clip = Actions.readClip(text);
            if (clip) actions.paste(clip); else if (text.trim()) actions.pasteText(text.trim());
          }, () => host.onNotice(say('pasteHint')));
        },
      },
      { label: say('duplicate'), keys: 'Ctrl+D', disabled: none, run: actions.duplicate },
      'line',
      { label: say('groupIt'), keys: 'Ctrl+G', disabled: none, run: actions.group },
      { label: say('frameIt'), keys: 'Ctrl+Alt+G', disabled: none, run: actions.frame },
      { label: say('mask'), keys: 'Ctrl+Alt+M', disabled: none, run: actions.mask },
      actions.isText ? { label: say('outlineText'), keys: 'Ctrl+E', run: outlineText } : { label: say('flatten'), keys: 'Ctrl+E', disabled: none, run: actions.flatten },
      { label: say('flipX'), keys: 'Shift+H', disabled: none, run: () => actions.flip('x') },
      { label: say('flipY'), keys: 'Shift+V', disabled: none, run: () => actions.flip('y') },
      { label: say('addLayout'), keys: 'Shift+A', disabled: none, run: actions.autoLayout },
      { label: say('ungroup'), keys: 'Ctrl+Shift+G', disabled: none || !actions.canUngroup, run: actions.ungroup },
      'line',
      { label: say('makeComponent'), keys: 'Ctrl+Alt+K', disabled: !canMake, run: actions.makeComponents },
      ...(isMain ? [{ label: say('addVariant'), run: () => actions.addVariant(say('variant')) }] : []),
      ...(canCombine ? [{ label: say('combineVariants'), run: () => actions.combineVariants(say('variant')) }] : []),
      ...(main ? [{ label: say('goToMain'), run: actions.goToMain }] : []),
      ...(changed ? [{ label: say('resetChanges'), run: actions.resetChanges }] : []),
      ...(instances ? [{ label: say('detach'), keys: 'Ctrl+Alt+B', run: actions.detachInstances }] : []),
      'line',
      { label: say('toFront'), keys: ']', disabled: none, run: () => actions.arrange('front') },
      { label: say('forward'), keys: 'Ctrl+]', disabled: none, run: () => actions.arrange('forward') },
      { label: say('backward'), keys: 'Ctrl+[', disabled: none, run: () => actions.arrange('backward') },
      { label: say('toBack'), keys: '[', disabled: none, run: () => actions.arrange('back') },
      'line',
      { label: say('sameFill'), disabled: none, run: () => actions.selectSame('fill') },
      { label: say('sameFont'), disabled: none, run: () => actions.selectSame('font') },
      { label: say('rename'), keys: 'F2', disabled: none, run: rename },
      { label: `${say('hide')} / ${say('show')}`, keys: 'Ctrl+Shift+H', disabled: none, run: actions.toggleHidden },
      { label: `${say('lock')} / ${say('unlock')}`, keys: 'Ctrl+Shift+L', disabled: none, run: actions.toggleLocked },
      { label: say('delete'), keys: 'Del', disabled: none, danger: true, run: actions.delete },
    ];
  };

  return (
    <div className="de-root" data-hidden={hidden || undefined} data-sheet={mobileSheet ?? undefined}>
      <header className="de-mobile-bar" aria-label={say('fileName')}>
        <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>
        <div className="de-mobile-bar__title">
          <strong>{name}</strong>
          <div className="de-status-row">
            <span role="status" data-status={status}>{statusText}</span>
            {canRetry && (
              <button type="button" className="de-retry-btn" onClick={() => host.onRetry?.()}>
                <RotateCw size={11} />
                <span>{say('retry')}</span>
              </button>
            )}
          </div>
        </div>
        <div className="de-mobile-bar__actions">
          <IconButton label={say('undo')} disabled={!canUndo} onClick={() => editor.undo()}><Undo2 size={17} /></IconButton>
          <IconButton label={say('redo')} disabled={!canRedo} onClick={() => editor.redo()}><Redo2 size={17} /></IconButton>
          <IconButton label={say('fitScreen')} onClick={() => editor.zoomToFit()}><Maximize2 size={16} /></IconButton>
          <IconButton
            label={say('layers')}
            on={mobileSheet === 'layers'}
            onClick={() => setMobileSheet((s) => (s === 'layers' ? null : 'layers'))}
          >
            <Layers size={17} />
          </IconButton>
          <IconButton
            label={say('properties')}
            on={mobileSheet === 'props'}
            className={hasSelection ? 'de-has-selection' : undefined}
            onClick={() => setMobileSheet((s) => (s === 'props' ? null : 'props'))}
          >
            <SlidersHorizontal size={17} />
          </IconButton>
        </div>
      </header>

      {mobileSheet && (
        <div
          className="de-sheet-backdrop"
          aria-hidden="true"
          onClick={() => setMobileSheet(null)}
        />
      )}

      {!hidden && (
        <aside
          className="de-side de-side--left"
          data-mobile-open={mobileSheet === 'layers' || undefined}
          aria-label={say('layersPanel')}
        >
          <header className="de-file">
            <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>
            <div>
              <h1>
                <EditableName value={name} label={say('fileName')} editing={renamingFile} onEditing={setRenamingFile}
                  onSave={(next) => editor.edit((e) => { e.name = next; })} />
              </h1>
              <div className="de-status-row">
                <p role="status" data-status={status}>{statusText}</p>
                {canRetry && (
                  <button type="button" className="de-retry-btn" onClick={() => host.onRetry?.()}>
                    <RotateCw size={11} />
                    <span>{say('retry')}</span>
                  </button>
                )}
              </div>
            </div>
          </header>
          <div className="de-sheet-head">
            <strong>{say('layersPanel')}</strong>
            <IconButton label={say('close')} onClick={() => setMobileSheet(null)}><X size={16} /></IconButton>
          </div>
          <LayersPanel actions={actions} renaming={renaming} onRenaming={setRenaming} finding={finding} onFinding={setFinding} onMenu={(x, y) => setMenu({ x, y })} />
        </aside>
      )}

      <main className="de-stage">
        {engine ? (
          <DesignCanvas
            editor={editor} engine={engine} label={say('canvas')}
            onContextMenu={(x, y) => setMenu({ x, y })} onDropFiles={(files, at) => void addFiles(files, at)}
          />
        ) : (
          <div className="de-wait" role="status">
            {failed ? (
              <>
                <strong>{say('loadFailed')}</strong>
                <p>{say('loadFailedHint')}</p>
                <button type="button" className="btn btn--primary" onClick={() => setAttempt((n) => n + 1)}>{say('tryAgain')}</button>
              </>
            ) : say('loading')}
          </div>
        )}
        <div className="de-toolbar" role="toolbar" aria-label={say('tools')}>
          {hidden && <IconButton label={say('back')} onClick={host.onClose}><ArrowLeft size={18} /></IconButton>}
          {TOOLBAR.map(({ tool: t, icon: Icon, key, primary }) => (
            <IconButton
              key={t}
              label={say(t)}
              hint={key || undefined}
              on={tool === t}
              className={primary ? undefined : 'de-tool-desktop-only'}
              onClick={() => { actions.setTool(t); focusCanvas(); }}
            >
              <Icon size={18} />
            </IconButton>
          ))}
          <IconButton
            label={say('moreTools')}
            on={secondaryActive || !!moreToolsMenu}
            className="de-tool-mobile-only"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMoreToolsMenu({ x: Math.max(8, r.left - 80), y: Math.max(56, r.top - 220) });
            }}
          >
            <Plus size={18} />
          </IconButton>
          <IconButton label={say('image')} hint="Ctrl+Shift+K" onClick={() => pickImage()}><ImageIcon size={18} /></IconButton>
          <span className="de-toolbar__line de-tool-desktop-only" />
          <IconButton label={say('undo')} hint="Ctrl+Z" className="de-tool-desktop-only" disabled={!canUndo} onClick={() => editor.undo()}><Undo2 size={18} /></IconButton>
          <IconButton label={say('redo')} hint="Ctrl+Shift+Z" className="de-tool-desktop-only" disabled={!canRedo} onClick={() => editor.redo()}><Redo2 size={18} /></IconButton>
        </div>
      </main>

      {!hidden && (
        <aside
          className="de-side de-side--right"
          data-mobile-open={mobileSheet === 'props' || undefined}
          aria-label={say('properties')}
          onMouseDown={(e) => {
            // Buttons shouldn't take the selection away from the words they style; fields have to.
            if (editor.state.editingText && !(e.target as HTMLElement).closest('input, select')) e.preventDefault();
          }}
        >
          <div className="de-sheet-head">
            <strong>{say('properties')}</strong>
            <div className="de-sheet-head__right">
              <button
                type="button"
                className="de-sheet-zoom"
                onClick={() => editor.zoomToFit()}
              >
                {Math.round(zoom * 100)}% · {say('zoomFit')}
              </button>
              <IconButton label={say('close')} onClick={() => setMobileSheet(null)}><X size={16} /></IconButton>
            </div>
          </div>
          <header className="de-zoom">
            <button type="button" aria-haspopup="menu" aria-label={`${say('zoom')} ${Math.round(zoom * 100)}%`} onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setZoomMenu({ x: r.left, y: r.bottom + 4 });
            }}>{Math.round(zoom * 100)}%<ChevronDown size={13} /></button>
          </header>
          <PropertiesPanel actions={actions} onPickImage={pickImage}>
            {engine && <ExportSection actions={actions} engine={engine} host={host} />}
          </PropertiesPanel>
        </aside>
      )}

      {moreToolsMenu && (
        <Menu
          x={moreToolsMenu.x}
          y={moreToolsMenu.y}
          label={say('moreTools')}
          onClose={() => setMoreToolsMenu(null)}
          items={SECONDARY_TOOLS.map(({ tool: t, key }) => ({
            label: say(t),
            keys: key || undefined,
            run: () => { actions.setTool(t); focusCanvas(); },
          }))}
        />
      )}

      <input
        ref={picker} type="file" accept="image/*" multiple hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          const use = useImage.current;
          useImage.current = null;
          if (!files.length) return;
          if (!use) { void addFiles(files); return; }
          void host.addImage(files[0]).catch(() => null).then((image) => {
            if (!image) { host.onNotice(say('imageFailed', { name: files[0].name })); return; }
            editor.edit((edit) => { edit.images = { ...edit.images, [image.id]: image }; }, 'image');
            use(image.id);
          });
        }}
      />
      {menu && <Menu x={menu.x} y={menu.y} label={say('layer')} items={menuItems()} onClose={() => setMenu(null)} />}
      {zoomMenu && (
        <Menu x={zoomMenu.x} y={zoomMenu.y} label={say('zoom')} onClose={() => setZoomMenu(null)} items={[
          { label: say('zoomIn'), keys: '+', run: () => editor.zoomBy(1.25) },
          { label: say('zoomOut'), keys: '-', run: () => editor.zoomBy(0.8) },
          { label: say('zoom100'), keys: 'Shift+0', run: () => editor.zoomTo(1) },
          { label: say('zoomFit'), keys: 'Shift+1', run: () => editor.zoomToFit() },
          { label: say('zoomSelection'), keys: 'Shift+2', disabled: !actions.has, run: () => editor.zoomToSelection() },
          'line',
          { label: say('hidePanels'), keys: 'Ctrl+\\', run: () => editor.set({ panelsHidden: true }) },
        ]} />
      )}
    </div>
  );
}

function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const fileName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').trim().slice(0, 80) || 'design';

function ExportSection({ actions, engine, host }: { actions: Actions; engine: Engine; host: DesignHost }) {
  const say = useSay();
  const { editor } = actions;
  const selection = useStore(editor.store, (s) => s.selection);
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const [scale, setScale] = useState('1');
  const [format, setFormat] = useState<ExportFormat>('png');
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>, failure: StringKey) => {
    setBusy(true);
    try { await work(); } catch (e) {
      host.onNotice(say(e instanceof Error && e.message === 'export-too-large' ? 'exportTooLarge' : failure));
    } finally { setBusy(false); }
  };
  const download = () => run(async () => {
    const { doc } = editor.state;
    if (format === 'pdf') {
      saveFile(await engine.exportPdf(doc, selection), `${fileName(selection.length > 1 ? doc.name : layerName(doc.nodes[selection[0]]))}.pdf`);
      return;
    }
    const used = new Map<string, number>();
    for (const id of selection) {
      const base = fileName(layerName(doc.nodes[id])) + (scale === '1' || format === 'svg' ? '' : `@${scale}x`);
      const n = (used.get(base) ?? 0) + 1;
      used.set(base, n);
      saveFile(format === 'svg' ? await engine.exportSvg(doc, id) : await engine.exportNode(doc, id, Number(scale), format), `${base}${n > 1 ? ` ${n}` : ''}.${format}`);
    }
  }, 'exportFailed');
  const copyCode = (kind: 'brief' | 'page') => run(async () => {
    const text = await engine.exportCode(editor.state.doc, selection[0], kind);
    await navigator.clipboard.writeText(text);
    host.onNotice(say('copied'));
  }, 'copyFailed');
  const place = (kind: 'live' | 'image') => run(async () => {
    const { doc } = editor.state;
    for (const id of selection) {
      const box = engine.exportBounds(doc, id);
      const picture = kind === 'live' ? await drawPicture(engine, doc, id)
        : await engine.exportNode(doc, id, Math.min(Number(scale), 4096 / Math.max(box.width, box.height)), 'png');
      await host.toCanvas!(kind, id, layerName(doc.nodes[id]), picture, box.width, box.height);
    }
    host.onNotice(say('toCanvasDone'));
  }, 'toCanvasFailed');

  return (
    <>
      <Section title={say('export')}>
        <div className="de-grid">
          {format !== 'svg' && format !== 'pdf' && <SelectField label={say('exportScale')} value={scale} onChange={setScale} options={['0.5', '1', '2', '3', '4'].map((v) => ({ value: v, label: `${v}x` }))} />}
          <SelectField<ExportFormat> label={say('exportFormat')} value={format} onChange={setFormat} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }, { value: 'webp', label: 'WebP' }, { value: 'svg', label: 'SVG' }, { value: 'pdf', label: 'PDF' }]} />
        </div>
        {(format === 'svg' || format === 'pdf') && <p className="de-hint">{say(format === 'svg' ? 'svgHint' : 'pdfHint')}</p>}
        <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={busy} onClick={() => void download()}>
          <Download size={15} />
          <span>{selection.length > 1 && format !== 'pdf' ? say('downloadMany', { count: selection.length }) : say('download', { name: nodes[selection[0]] ? layerName(nodes[selection[0]]) : '' })}</span>
        </button>
      </Section>
      {selection.length === 1 && (
        <Section title={say('code')}>
          <div className="de-grid">
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void copyCode('brief')}>{say('copyForAi')}</button>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void copyCode('page')}>{say('copyHtml')}</button>
          </div>
          <p className="de-hint">{say('codeHint')}</p>
        </Section>
      )}
      {host.toCanvas && (
        <Section title={say('toCanvas')}>
          <div className="de-grid">
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void place('live')}>{say('toCanvasLive')}</button>
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void place('image')}>{say('toCanvasImage')}</button>
          </div>
        </Section>
      )}
    </>
  );
}
