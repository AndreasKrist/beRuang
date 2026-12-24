import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Ellipsis, Palette, Frame, LayoutTemplate, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useStore } from 'zustand';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { friendlyError } from '../utils/friendlyError';
import {
  consumePageDesignAutoRetry,
  decideDesignLoadRetry,
  getPageDesignAutoRetries,
  shouldRunDesignListTimeout,
} from '../utils/lazyRetry';
import { useLanguage } from '../i18n/translations';
import '../styles/design.css';
import { LiveSaver, LOST } from './live';
import { Notice } from './ui/Notice';
import { type BranchesApi, type ShareAccess, DesignFiles, DesignSaver, type DesignSummary, type OpenedDesign, type SpaceTokensSnapshot } from './files';
import { drawCover } from './thumbnail';
import type { SpaceComponentLibrary } from './model/library';
import { STARTER_KIT_ITEMS, type StarterKitId } from './model/starterKit';
import type { DesignTemplate } from './model/templates';
import type { DesignStyles } from './model/types';
import { drawPicture } from './engine/picture';
import { useSay, kitSize, KIT_NAMES } from './strings';
import type { SpaceReferences } from './ui/AssetsAndRefsPanel';
import { EditableName, IconButton, Menu } from './ui/controls';
import { DesignEditor, type DesignHost } from './ui/DesignEditor';
import type { WorkspaceLinksApi } from './ui/LayerLinksOverlay';

const BrandKit = lazy(() => import('./ui/BrandKit'));
const Examples = lazy(() => import('./ui/Examples'));
const NewDesignDialog = lazy(() => import('./ui/NewDesignDialog'));
const TemplateGallery = lazy(() => import('./ui/TemplateGallery').then((m) => ({ default: m.TemplateGallery })));

export interface DesignQuotaInfo {
  used: number;
  limit: number | null;
  planName: string;
  isSharedSpace?: boolean;
}

interface Props {
  files: DesignFiles;
  spaceId: string;
  spaceName?: string;
  references?: SpaceReferences;
  quota?: DesignQuotaInfo | null;
  /** Design to show in the editor, and the layer to jump to. */
  openId: string | null;
  focusNode: string | null;
  onOpen: (id: string | null) => void;
  /** Layers of a design that have a live card, so their pictures can be kept fresh. */
  liveNodes: (designId: string) => string[];
  buildWorkspaceLinks?: (designId: string, designName: string) => WorkspaceLinksApi;
  onDesignsChanged?: (delta?: number) => void;
  /** A design is gone for good, here or on another device: what linked to it can let go. */
  onDeleted?: (designId: string) => void;
  toCanvas?: (designId: string, ...rest: Parameters<NonNullable<DesignHost['toCanvas']>>) => Promise<void>;
}

type Listed = DesignSummary & { onlyHere: boolean };

export default function DesignView({ files, spaceId, spaceName, references, quota, openId, focusNode, onOpen, liveNodes, buildWorkspaceLinks, onDesignsChanged, onDeleted, toCanvas }: Props) {
  const say = useSay();
  const [lang] = useLanguage();
  const [designs, setDesigns] = useState<Listed[] | null>(null);
  const [templates, setTemplates] = useState<DesignTemplate[]>([]);
  const [renamingTpl, setRenamingTpl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; design: Listed } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Listed | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [branding, setBranding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [offlineList, setOfflineList] = useState(false);
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const refresh = useCallback(async (showSkeleton = false) => {
    const reqId = ++requestIdRef.current;
    if (showSkeleton) setDesigns(null);
    setFailed(false);
    setLoadTimedOut(false);
    setLoadAttempt((n) => n + 1);

    const runOnce = async (): Promise<boolean> => {
      try {
        const { designs: next, offline, error } = await files.list(spaceId);
        if (!mountedRef.current || reqId !== requestIdRef.current) return true;
        if (offline && !next.length) {
          const action = decideDesignLoadRetry({
            kind: 'data',
            autoRetriesUsed: getPageDesignAutoRetries(),
            canReload: false,
          });
          if (action === 'retry') {
            consumePageDesignAutoRetry();
            console.warn('[beRuang Design] first list load failed; retrying once automatically:', error || 'offline');
            return false;
          }
          console.warn('[beRuang Design] list load failed; showing retry UI:', error || 'offline');
        }
        setDesigns(next);
        setOfflineList(offline);
        setFailed(offline && !next.length);
        setLoadTimedOut(false);
        return true;
      } catch (err) {
        if (!mountedRef.current || reqId !== requestIdRef.current) return true;
        const msg = err instanceof Error ? err.message : String(err);
        const action = decideDesignLoadRetry({
          kind: 'data',
          autoRetriesUsed: getPageDesignAutoRetries(),
          canReload: false,
        });
        if (action === 'retry') {
          consumePageDesignAutoRetry();
          console.warn('[beRuang Design] first list load threw; retrying once automatically:', msg);
          return false;
        }
        console.warn('[beRuang Design] list load threw after retry; showing retry UI:', msg);
        setDesigns([]);
        setOfflineList(true);
        setFailed(true);
        setLoadTimedOut(false);
        return true;
      }
    };

    const done = await runOnce();
    if (!done && mountedRef.current && reqId === requestIdRef.current) {
      await new Promise((r) => window.setTimeout(r, 400));
      if (!mountedRef.current || reqId !== requestIdRef.current) return;
      await runOnce();
    }
  }, [files, spaceId]);

  useEffect(() => {
    if (!shouldRunDesignListTimeout({ openId, designsLoaded: designs !== null, failed })) {
      setLoadTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      console.warn('[beRuang Design] list load exceeded 14.5s slow-load safety timer; showing retry UI.');
      setLoadTimedOut(true);
    }, 14_500);
    return () => window.clearTimeout(timer);
  }, [openId, designs, failed, loadAttempt, files, spaceId]);

  // Reset list when switching space or account so stale designs from another space never linger.
  const scopeRef = useRef<{ files: DesignFiles; spaceId: string }>({ files, spaceId });
  useEffect(() => {
    const scopeChanged = scopeRef.current.files !== files || scopeRef.current.spaceId !== spaceId;
    scopeRef.current = { files, spaceId };
    let live = true;
    const sync = () =>
      files.sendUnsent(openId ?? undefined, spaceId)
        .then((synced) => {
          if (live && synced > 0) {
            onDesignsChanged?.(0);
            if (!openId) void refresh(false);
          }
        })
        .catch(() => {});
    if (openId) {
      if (scopeChanged) setDesigns(null);
      setLoadTimedOut(false);
      void sync();
    } else {
      void refresh(scopeChanged).then(sync);
    }
    const onOnline = () => { void sync().then(() => { if (live && !openId) void refresh(false); }); };
    window.addEventListener('online', onOnline);
    return () => {
      live = false;
      window.removeEventListener('online', onOnline);
    };
  }, [openId, refresh, files, spaceId]);

  const refreshTemplates = useCallback(async () => {
    try {
      const list = await files.listTemplates();
      if (mountedRef.current) setTemplates(list);
    } catch {
      // Non-fatal
    }
  }, [files]);

  useEffect(() => {
    if (!openId) void refreshTemplates();
  }, [openId, refreshTemplates]);

  // A deleted design takes the focus with it: on to the one that is in its place now, or the last one, or the heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const goneAt = useRef<number | null>(null);
  useEffect(() => {
    if (busy || goneAt.current === null) return;
    const cards = grid.current?.querySelectorAll<HTMLElement>('.design-card__open') ?? [];
    const next = cards[Math.min(goneAt.current, cards.length - 1)];
    goneAt.current = null;
    if (document.activeElement === document.body) (next ?? heading.current)?.focus();
  }, [busy, designs]);

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); } catch (e) { setNotice(friendlyError(e, say('openFailed'))); }
    await refresh();
    setBusy(false);
  };

  /** Shows a new name right away; the list from the server comes a moment later. */
  const rename = (id: string, name: string) => setDesigns((list) => list?.map((d) => (d.id === id ? { ...d, name } : d)) ?? null);

  const when = (time: number) => {
    const minutes = Math.round((Date.now() - time) / 60_000);
    if (minutes < 1) return say('justNow');
    const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
    if (minutes < 60) return format.format(-minutes, 'minute');
    if (minutes < 60 * 24) return format.format(-Math.round(minutes / 60), 'hour');
    if (minutes < 60 * 24 * 30) return format.format(-Math.round(minutes / 1440), 'day');
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(time);
  };

  const atDesignLimit = Boolean(quota && !quota.isSharedSpace && quota.limit !== null && quota.used >= quota.limit);
  const quotaLabel = quota
    ? quota.limit === null
      ? say('designQuotaUnlimited', { used: String(quota.used) })
      : say('designQuotaUsed', { used: String(quota.used), limit: String(quota.limit) })
    : null;
  const quotaLimitMessage = quota && quota.limit !== null
    ? say('designQuotaFull', { plan: quota.planName, used: String(quota.used), limit: String(quota.limit) })
    : null;
  const quotaTooltip = quota
    ? quota.limit === null
      ? quotaLabel
      : atDesignLimit
        ? quotaLimitMessage
        : say('designQuotaTooltip', { used: String(quota.used), limit: String(quota.limit) })
    : null;

  /** Starts a design and opens it, unless the plan is full. */
  const start = (make: () => Promise<{ id: string }>) => {
    if (atDesignLimit && quotaLimitMessage) {
      setNotice(quotaLimitMessage);
      return;
    }
    void act(async () => {
      const created = await make();
      setStarting(false);
      onDesignsChanged?.(1);
      onOpen(created.id);
    });
  };
  const firstPage = `${say('page')} 1`;
  const createFromTemplate = (tpl: DesignTemplate) => start(() => files.createFromTemplate(spaceId, tpl, firstPage));
  const createFromStarter = (kitId: StarterKitId, name: string) => start(() => files.createFromStarterKit(spaceId, kitId, name, firstPage, lang));
  const createFromGallery = (id: string) => start(async () => files.createFromTemplate(spaceId, await (await import('./gallery')).loadTemplate(id, lang), firstPage));

  const mine = templates.length === 0 ? <p className="designs__tpl-empty">{say('templateEmpty')}</p> : (
    <ul className="designs__tpl-row">
      {templates.map((tpl) => (
        <li key={tpl.id} className="designs__tpl-card">
          <button
            type="button"
            className="designs__tpl-btn"
            disabled={busy || atDesignLimit}
            title={atDesignLimit ? (quotaLimitMessage ?? undefined) : tpl.name}
            onClick={() => createFromTemplate(tpl)}
          >
            <span className="designs__tpl-art">
              {tpl.preview ? <img src={tpl.preview} alt="" draggable={false} /> : <LayoutTemplate size={20} strokeWidth={1.5} />}
            </span>
            <span className="designs__tpl-meta">
              {renamingTpl === tpl.id ? (
                <EditableName
                  value={tpl.name}
                  label={say('renameTemplate')}
                  editing
                  onEditing={(on) => { if (!on) setRenamingTpl(null); }}
                  onSave={(name) => void act(async () => { await files.renameTemplate(tpl.id, name); await refreshTemplates(); })}
                />
              ) : (
                <strong>{tpl.name}</strong>
              )}
              <small>{tpl.width} × {tpl.height}</small>
            </span>
          </button>
          <div className="designs__tpl-actions">
            <IconButton label={say('renameTemplate')} onClick={() => setRenamingTpl(tpl.id)}><Pencil size={12} /></IconButton>
            <IconButton label={say('deleteTemplate')} onClick={() => void act(async () => { await files.deleteTemplate(tpl.id); await refreshTemplates(); })}><Trash2 size={12} /></IconButton>
          </div>
        </li>
      ))}
    </ul>
  );
  const kit = (
    <ul className="designs__tpl-row">
      {STARTER_KIT_ITEMS.map((kit) => (
        <li key={kit.id} className="designs__tpl-card designs__tpl-card--kit">
          <button
            type="button"
            className="designs__tpl-btn"
            disabled={busy || atDesignLimit}
            title={atDesignLimit ? (quotaLimitMessage ?? undefined) : say(KIT_NAMES[kit.id])}
            onClick={() => createFromStarter(kit.id, say(KIT_NAMES[kit.id]))}
          >
            <span className="designs__tpl-art designs__tpl-art--kit"><Sparkles size={16} /></span>
            <span className="designs__tpl-meta">
              <strong>{say(KIT_NAMES[kit.id])}</strong>
              <small>{kitSize(kit.sizeLabel, say)}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="designs">
      {designs && designs.length > 0 && (
        <div className="designs__head">
          <div className="designs__head-left">
            <h2 ref={heading} tabIndex={-1}>{say('designs')}</h2>
            {quotaLabel && (
              <span className={`designs__quota${atDesignLimit ? ' is-full' : ''}`} title={quotaTooltip ?? undefined}>
                {quotaLabel}
              </span>
            )}
          </div>
          <div className="designs__head-left">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => setBranding(true)}><Palette size={16} /><span>{say('brandKit')}</span></button>
          <button type="button" className="btn btn--primary btn--sm" disabled={busy || atDesignLimit} title={atDesignLimit ? (quotaLimitMessage ?? undefined) : undefined} onClick={() => setStarting(true)}><Plus size={16} /><span>{say('newDesign')}</span></button>
          </div>
        </div>
      )}
      {!openId && atDesignLimit && quotaLimitMessage && (
        <div className="designs__limit-banner" role="status">
          {quotaLimitMessage}
        </div>
      )}
      {!openId && (failed || (designs === null && loadTimedOut)) && (
        <div className="designs__empty" role="alert">
          <p>{say('listFailed')}</p>
          <button type="button" className="btn btn--secondary" onClick={() => void refresh(true)}>{say('tryAgain')}</button>
        </div>
      )}
      {!openId && designs && !designs.length && !failed && (
        <div className="designs__empty">
          <h2 ref={heading} tabIndex={-1}>{say('emptyTitle')}</h2>
          <p>{say('emptyHint')}</p>
          {quotaLabel && (
            <span className={`designs__quota${atDesignLimit ? ' is-full' : ''}`} title={quotaTooltip ?? undefined}>{quotaLabel}</span>
          )}
          <button type="button" className="btn btn--primary" disabled={busy || atDesignLimit} title={atDesignLimit ? (quotaLimitMessage ?? undefined) : undefined} onClick={() => setStarting(true)}><Plus size={16} /><span>{say('newDesign')}</span></button>
          <button type="button" className="de-link" onClick={() => setBranding(true)}>{say('brandKit')}</button>
        </div>
      )}
      {!openId && designs && !designs.length && !failed && (
        <Suspense fallback={null}><Examples disabled={busy || atDesignLimit} onOpen={(ex) => start(async () => files.createFrom(spaceId, await (await import('./examples')).buildExample(ex, lang, firstPage)))} /></Suspense>
      )}
      {!openId && !designs && !failed && !loadTimedOut && <div className="loading-skeleton" aria-busy="true"><div className="skeleton-card" /><div className="skeleton-card" /></div>}
      {!openId && designs && !failed && (
        <section className="designs__templates" aria-label={say('startFromTemplate')}>
          <div className="designs__templates-head">
            <h3 className="designs__subhead">{say('startFromTemplate')}</h3>
            <button type="button" className="de-link" onClick={() => setStarting(true)}>{say('allTemplates')} <ArrowRight size={13} /></button>
          </div>
          <Suspense fallback={<div className="designs__row-wait" />}>
            <div className="designs__row"><TemplateGallery most={12} disabled={busy || atDesignLimit} onPick={(t) => createFromGallery(t.id)} /></div>
          </Suspense>
        </section>
      )}
      <ul className="designs__grid" ref={grid}>
        {designs?.map((d) => (
          <li key={d.id} className="design-card">
            <button type="button" className="design-card__open" aria-label={say('open', { name: d.name })} onClick={() => onOpen(d.id)}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, design: d }); }}>
              <span className="design-card__art"><CardPicture key={d.preview} src={d.preview} /></span>
            </button>
            <div className="design-card__meta">
              <div>
                {renaming === d.id
                  ? <EditableName value={d.name} label={say('rename')} editing onEditing={(on) => { if (!on) setRenaming(null); }} onSave={(name) => { rename(d.id, name); void act(() => files.rename(d.id, name)); }} />
                  : <strong title={d.name}>{d.name}</strong>}
                <span>{d.onlyHere ? say(offlineList ? 'localDraft' : 'onlyHere') : say('edited', { when: when(d.updatedAt) })}</span>
              </div>
              <IconButton label={say('more', { name: d.name })} aria-haspopup="menu" onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4, design: d });
              }}><Ellipsis size={18} /></IconButton>
            </div>
          </li>
        ))}
      </ul>
      {branding && (
        <Suspense fallback={null}><BrandKit files={files} spaceId={spaceId} spaceName={spaceName} templates={templates} onNotice={setNotice} onClose={() => setBranding(false)} onUse={(t) => { setBranding(false); createFromTemplate(t); }} /></Suspense>
      )}
      {starting && (
        <Suspense fallback={null}>
          <NewDesignDialog
            disabled={busy || atDesignLimit} mine={mine} kit={kit} onClose={() => setStarting(false)}
            onBlank={() => start(() => files.create(spaceId, say('untitled'), firstPage))}
            onSize={(name, width, height, print) => start(async () => files.createFromTemplate(spaceId, (await import('./gallery')).blankTemplate(name, width, height, print), firstPage))}
            onTemplate={(t) => createFromGallery(t.id)}
          />
        </Suspense>
      )}
      {menu && (
        <Menu x={menu.x} y={menu.y} label={menu.design.name} onClose={() => setMenu(null)} items={[
          { label: say('rename'), run: () => setRenaming(menu.design.id) },
          { label: say('duplicateFile'), run: () => void act(async () => { await files.duplicate(menu.design.id, say('copyOf', { name: menu.design.name })); onDesignsChanged?.(1); }) },
          { label: say('deleteFile'), danger: true, run: () => setDeleting(menu.design) },
        ]} />
      )}
      {deleting && (
        <ConfirmDialog title={say('deleteTitle', { name: deleting.name })} action={say('deleteFile')} onClose={() => setDeleting(null)}
          onConfirm={() => { const { id } = deleting; const at = designs?.findIndex((d) => d.id === id) ?? -1; setDeleting(null); void act(async () => { goneAt.current = Math.max(0, at); await files.remove(id); onDeleted?.(id); onDesignsChanged?.(-1); }); }}>
          {say('deleteText')}
        </ConfirmDialog>
      )}
      {openId && createPortal(
        <OpenDesign
          key={openId}
          files={files}
          id={openId}
          spaceName={spaceName}
          references={references}
          focusNode={focusNode}
          onNotice={setNotice}
          onGone={onDeleted}
          onClose={() => onOpen(null)}
          onNamed={rename}
          onSwitch={onOpen}
          liveNodes={() => liveNodes(openId)}
          buildWorkspaceLinks={buildWorkspaceLinks}
          toCanvas={toCanvas && ((...args) => toCanvas(openId, ...args))}
        />,
        document.body,
      )}
      {createPortal(<Notice text={notice} onDone={() => setNotice(null)} />, document.body)}
    </div>
  );
}

/** The picture of a design, or a sign for one when there is none or it can't be read. */
function CardPicture({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false);
  return src && !broken ? <img src={src} alt="" draggable={false} onError={() => setBroken(true)} /> : <Frame size={34} strokeWidth={1.4} />;
}

export function OpenDesign({ guest, onNamed, files, id, spaceName, references, focusNode, onClose, onSwitch, onNotice, onGone, liveNodes, buildWorkspaceLinks, toCanvas }: {
  /** Opens another one instead: a branch, or the design a branch belongs to. */
  onSwitch?: (id: string) => void;
  /** Came in through a share link: what belongs to the space stays out of reach. */
  guest?: boolean;
  /** What the design is called when it closes. */
  onNamed?: (id: string, name: string) => void;
  onGone?: (id: string) => void;
  files: DesignFiles; liveNodes: () => string[]; buildWorkspaceLinks?: (designId: string, designName: string) => WorkspaceLinksApi; id: string; spaceName?: string; references?: SpaceReferences; focusNode: string | null; onClose: () => void; onNotice: (text: string) => void; toCanvas?: DesignHost['toCanvas'];
}) {
  const say = useSay();
  const [opened, setOpened] = useState<(OpenedDesign & { saver: DesignSaver | LiveSaver }) | null>(null);
  const [spaceTokens, setSpaceTokens] = useState<SpaceTokensSnapshot | null>(null);
  const [spaceLibrary, setSpaceLibrary] = useState<SpaceComponentLibrary | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const words = useRef(say);
  words.current = say;
  const live = useRef(liveNodes);
  live.current = liveNodes;
  const drawCards = useRef<(() => Promise<void>) | null>(null);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    let live = true;
    let saver: DesignSaver | LiveSaver | null = null;
    files.open(id).then((found) => {
      if (!live) return;
      saver = found.live ? new LiveSaver(files, found.doc, found.spaceId, found.revision ?? 0, found.live) : new DesignSaver(files, found.doc, found.spaceId, found.revision);
      saver.copyName = (name) => words.current('copyOf', { name });
      if (saver instanceof LiveSaver) saver.branchOf = found.branch?.of;
      if (found.lost) saver.status.setState({ status: 'failed', problem: LOST });
      setOpened({ ...found, saver });
      if (guest) return;
      void files.loadSpaceTokens(found.spaceId).then((snap) => { if (live) setSpaceTokens(snap); }).catch(() => {});
      void files.loadSpaceLibrary(found.spaceId).then((lib) => { if (live) setSpaceLibrary(lib); }).catch(() => {});
    }, (e) => {
      if (!live) return;
      const reason = e instanceof Error ? e.message : '';
      if (reason === 'design-gone') gone.current?.(id);
      setProblem(words.current(reason === 'newer-version' ? 'newerVersion' : reason === 'design-gone' ? 'designGone' : 'openFailed'));
    });
    const flush = () => saver?.flush();
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    const bye = () => (saver instanceof LiveSaver ? saver.goodbye() : flush());
    window.addEventListener('pagehide', bye);
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      live = false;
      window.removeEventListener('pagehide', bye);
      window.removeEventListener('online', flush);
      document.removeEventListener('visibilitychange', onHide);
      flush();
      // Closing waits for the last changes by itself; this is for when the page goes some other way.
      if (saver instanceof LiveSaver) { const last = saver; window.setTimeout(() => last.end(), 8_000); }
    };
  }, [files, id, guest]);

  // The editor covers the app, so nothing behind it should take focus or keys.
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;
    root.inert = true;
    return () => { root.inert = false; };
  }, []);

  const named = useRef<string | null>(null);
  const tellName = useRef(onNamed);
  tellName.current = onNamed;
  const close = useCallback(async (next?: string) => {
    setClosing(true);
    if (named.current && opened && !opened.branch) tellName.current?.(opened.doc.id, named.current);
    // Never trap someone here: the design is safe on this device even when the upload drags on.
    if (opened) await Promise.race([opened.saver.close().then(() => drawCards.current?.()), new Promise((r) => setTimeout(r, 6000))]).catch(() => {});
    if (next && onSwitch) onSwitch(next); else onClose();
  }, [opened, onClose, onSwitch]);

  const onSaveSpaceTokens = useCallback(async (styles: DesignStyles): Promise<SpaceTokensSnapshot | null> => {
    if (!opened) return null;
    const snap = await files.saveSpaceTokens(opened.spaceId, styles);
    setSpaceTokens(snap);
    return snap;
  }, [files, opened]);

  const onSaveSpaceLibrary = useCallback(async (lib: SpaceComponentLibrary): Promise<SpaceComponentLibrary | null> => {
    if (!opened) return null;
    const saved = await files.saveSpaceLibrary(opened.spaceId, lib);
    setSpaceLibrary(saved);
    return saved;
  }, [files, opened]);

  const versions = useMemo(() => (opened && !guest ? {
    list: () => files.listVersions(opened.doc.id),
    save: (name: string, doc: OpenedDesign['doc']) => files.saveVersion(opened.doc.id, name, doc),
    load: (versionId: string) => files.loadVersion(opened.doc.id, versionId),
    remove: (versionId: string) => files.deleteVersion(opened.doc.id, versionId),
  } : undefined), [files, opened, guest]);

  const branches = useMemo<BranchesApi | undefined>(() => (opened?.live && files.cloud?.branches && onSwitch ? {
    openId: opened.doc.id,
    list: () => files.cloud!.branches!.list(opened.doc.id),
    create: (name, doc) => files.createBranch(doc, name),
    open: (next) => void close(next),
    base: (branchId) => files.branchBase(branchId),
    load: (other) => files.peek(other),
    rename: (branchId, name) => files.cloud!.branches!.rename(branchId, name),
    write: (other, make) => files.write(other, make),
    merged: (branchId) => files.cloud!.branches!.merged(branchId),
    unmerged: (branchId, at) => files.cloud!.branches!.unmerged(branchId, at),
    ...(guest ? {} : { remove: (branchId: string) => files.cloud!.branches!.remove(branchId) }),
  } : undefined), [files, opened, guest, onSwitch, close]);

  const comments = useMemo(() => (opened ? {
    list: () => files.listComments(opened.doc.id),
    add: (pageId: string, x: number, y: number, text: string) => files.addComment(opened.doc.id, pageId, x, y, text),
    reply: (commentId: string, text: string) => files.replyComment(opened.doc.id, commentId, text),
    resolve: (commentId: string, resolved: boolean) => files.resolveComment(opened.doc.id, commentId, resolved),
    remove: (commentId: string) => files.deleteComment(opened.doc.id, commentId),
  } : undefined), [files, opened]);

  const share = useMemo(() => (opened && files.cloud && !guest ? {
    get: () => files.getShareLink(opened.doc.id),
    save: (mode: 'design' | 'prototype', access: ShareAccess) => files.createOrUpdateShareLink(opened.doc.id, mode, access),
    revoke: () => files.revokeShareLink(opened.doc.id),
  } : undefined), [files, opened, guest]);

  const exportsApi = useMemo(() => (opened && !guest ? files.cloud?.exports?.(opened.doc.id) : undefined), [files, opened, guest]);

  const templatesApi = useMemo(() => ({
    list: () => files.listTemplates(),
    save: (tpl: DesignTemplate) => files.saveTemplate(tpl),
    rename: (tplId: string, name: string) => files.renameTemplate(tplId, name),
    remove: (tplId: string) => files.deleteTemplate(tplId),
  }), [files]);

  const customFontsApi = useMemo(() => (opened && !guest ? {
    list: () => files.listSpaceFonts(opened.spaceId),
    upload: (file: File) => files.uploadSpaceFont(opened.spaceId, file),
    remove: (fontId: string) => files.deleteSpaceFont(opened.spaceId, fontId),
  } : undefined), [files, opened, guest]);

  const workspaceLinks = useMemo(
    () => (opened && buildWorkspaceLinks ? buildWorkspaceLinks(opened.doc.id, opened.doc.name) : undefined),
    [opened, buildWorkspaceLinks],
  );

  const host = useMemo<DesignHost | null>(() => opened && ({
    onChange: (doc) => { named.current = doc.name; opened.saver.change(doc); },
    onClose: () => void close(),
    onRetry: () => opened.saver.retry(),
    onNotice,
    loadImage: (image) => files.image(image),
    addImage: (file) => files.addImage(file),
    searchPhotos: files.cloud?.searchPhotos,
    exports: exportsApi,
    toCanvas,
    spaceName,
    spaceTokens,
    ...(guest ? {} : { onSaveSpaceTokens, onSaveSpaceLibrary }),
    spaceLibrary,
    versions,
    branches,
    branch: opened.branch,
    comments,
    share,
    templates: templatesApi,
    customFonts: customFontsApi,
    workspaceLinks,
    references,
    onReady: ({ editor, engine }) => {
      const before = editor.state.doc;
      drawCards.current = async () => {
        const { doc } = editor.state;
        // A copy made after a conflict is another design; the cards still show the original.
        if (doc === before || opened.saver.status.getState().conflict) return;
        const nodes = live.current().filter((n) => doc.nodes[n]).slice(0, 20);
        const pictures = [];
        for (const nodeId of nodes) pictures.push({ nodeId, picture: await drawPicture(engine, doc, nodeId) });
        await files.savePictures(doc.id, pictures);
      };
      if (opened.saver instanceof LiveSaver) {
        opened.saver.onTextTaken = (name) => onNotice(words.current('textTaken', { name }));
        opened.saver.attach(editor);
      }
      opened.saver.onImageStored = (imageId, storageId) => editor.setImageStorage(imageId, storageId);
      opened.saver.drawPreview = async () => {
        const { doc } = editor.state;
        return await drawCover(engine, doc);
      };
    },
  }), [opened, close, files, onNotice, toCanvas, spaceName, spaceTokens, onSaveSpaceTokens, spaceLibrary, onSaveSpaceLibrary, versions, branches, comments, share, templatesApi, customFontsApi, exportsApi, workspaceLinks, references, guest]);

  if (!opened || !host) {
    return (
      <div className="de-root" data-hidden>
        <div className="de-stage">
          <div className="de-wait" role={problem ? 'alert' : 'status'}>
            {problem ?? say('loading')}
            {problem && <button type="button" className="btn btn--primary" onClick={onClose}>{say('back')}</button>}
          </div>
        </div>
      </div>
    );
  }
  return <WithStatus opened={opened} host={host} focusNode={focusNode} closing={closing} onNotice={onNotice} />;
}

function WithStatus({ opened, host, focusNode, closing, onNotice }: {
  opened: OpenedDesign & { saver: DesignSaver | LiveSaver }; host: DesignHost; focusNode: string | null; closing: boolean; onNotice: (text: string) => void;
}) {
  const say = useSay();
  const status = useStore(opened.saver.status, (s) => s.status);
  const problem = useStore(opened.saver.status, (s) => s.problem);
  useEffect(() => {
    if (problem) onNotice(friendlyError(new Error(problem), say('saveFailed')));
  }, [problem]); // eslint-disable-line react-hooks/exhaustive-deps
  const conflict = useStore(opened.saver.status, (s) => s.conflict);
  useEffect(() => {
    if (conflict) onNotice(`${say('conflictTitle')}. ${say('conflictText', { name: conflict })}`);
  }, [conflict]); // eslint-disable-line react-hooks/exhaustive-deps
  return <DesignEditor doc={opened.doc} status={closing ? 'saving' : status} host={host} focusNode={focusNode} />;
}
