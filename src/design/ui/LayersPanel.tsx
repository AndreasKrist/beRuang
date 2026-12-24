import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, ChevronRight, Circle, CornerDownRight, Component, Diamond, Eye, EyeOff, Frame, Group, Image as ImageIcon, List, Lock, LockOpen, Minus, MoveRight, Plus, Search, Spline, Square, SquareDashed, Star, Triangle, Type,
} from 'lucide-react';
import { useStore } from 'zustand';
import { layerName, type Actions } from '../actions';
import { FONTS } from '../engine/fonts';
import { FontPicker } from './FontPicker';
import { addPage, removePage, reparent } from '../model/commands';
import { canAcceptChildren, instanceRoot } from '../model/components';
import { ancestorsOf, childrenOf, hasChildren, pageOf, sortedPages } from '../model/document';
import { isPlainList, runsOf } from '../model/runs';
import type { DesignNode } from '../model/types';
import { prefs, setPrefs } from '../prefs';
import { useSay, shownName, type Say } from '../strings';
import { announce } from './announce';
import { EditableName, focusCanvas, IconButton, Menu } from './controls';

const ROW = 28;

export function NodeIcon({ node }: { node: DesignNode }) {
  const Icon = node.component ? Component : node.instanceOf ? Diamond : node.slot && node.type === 'frame' ? SquareDashed : node.type === 'frame' ? Frame : node.type === 'group' ? Group : node.type === 'text' ? (node.textStyle?.list && node.textStyle.list !== 'none' ? List : Type) : node.type === 'ellipse' ? Circle
    : node.type === 'vector' ? Spline : node.type === 'line' ? (node.arrowEnd || node.arrowStart ? MoveRight : Minus)
      : node.type === 'polygon' ? ((node.starRatio ?? 1) < 1 ? Star : Triangle)
        : node.fills.some((f) => f.type === 'image') ? ImageIcon : Square;
  return <Icon size={14} aria-hidden="true" />;
}

/** A square with a hole: filled where the layers show. */
const MaskIcon = ({ light, inverted }: { light: boolean; inverted: boolean }) => (
  <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true">
    <rect x="0.5" y="0.5" width="12" height="12" rx="2" fill={inverted ? 'currentColor' : 'none'} stroke="currentColor" />
    {light
      ? <path d="M6.5 3a3.5 3.5 0 0 1 0 7z" fill={inverted ? 'var(--color-surface)' : 'currentColor'} />
      : <circle cx="6.5" cy="6.5" r="3" fill={inverted ? 'var(--color-surface)' : 'currentColor'} />}
  </svg>
);

interface Row { node: DesignNode; depth: number; full: boolean; open: boolean; faded: boolean; held: boolean }
/** `first`: under the row of an open frame, which is in it, before everything else. */
interface Drop { id: string; where: 'above' | 'inside' | 'below' | 'first' }
/** This close to the top or bottom, dragging scrolls the list. */
const EDGE = 36;

const NO_KEYS = { shiftKey: false, ctrlKey: false, metaKey: false };
interface RowActions {
  click: (node: DesignNode, at: number, e: React.MouseEvent<HTMLElement>) => void;
  menu: (node: DesignNode, e: React.MouseEvent) => void;
  hover: (id: string | null) => void;
  drag: (node: DesignNode, e: React.DragEvent) => void;
  over: (node: DesignNode, open: boolean, e: React.DragEvent<HTMLElement>) => void;
  drop: (e: React.DragEvent) => void;
  letGo: () => void;
  toggle: (id: string) => void;
  rename: (id: string | null) => void;
  patch: (id: string, change: Partial<DesignNode>) => void;
}

/** One layer in the list. */
const LayerRow = React.memo(function LayerRow({ node, depth, full, open, faded, held, at, say, on, picked, hover, editing, masked, mine, drop, place, brothers }: Row & {
  /** Which row of the whole list it is. */
  at: number; say: Say; on: RowActions; picked: boolean; hover: boolean; editing: boolean; masked: boolean; /** Part of a component or a copy of one. */ mine: boolean; drop?: Drop['where'];
  /** Only the rows in view are on the page, so each one says itself which of how many it is. */
  place: number; brothers: number;
}) {
  return (
    <div
      id={`de-row-${node.id}`} role="treeitem" aria-level={depth + 1} aria-selected={picked} aria-setsize={brothers} aria-posinset={place}
      aria-label={[layerName(node), ...(node.visible ? [] : [say('rowHidden')]), ...(node.locked ? [say('rowLocked')] : []), ...(node.mask ? [say('rowMask')] : [])].join(', ')}
      aria-expanded={full ? open : undefined}
      className="de-row" data-hover={hover || undefined} data-faded={faded || undefined} data-mask={node.mask ? (node.maskOff ? 'off' : 'on') : undefined} data-masked={masked || undefined} data-component={mine || undefined} data-slot={node.slot || undefined}
      data-drop={drop} data-drop-label={drop === 'inside' ? say('dropInto') : undefined}
      style={{ top: at * ROW, paddingLeft: 6 + depth * 14, '--line': `${20 + (depth + (drop === 'first' ? 1 : 0)) * 14}px` } as React.CSSProperties}
      draggable={!editing}
      onClick={(e) => on.click(node, at, e)} onContextMenu={(e) => on.menu(node, e)}
      onPointerEnter={() => on.hover(node.id)} onPointerLeave={() => on.hover(null)}
      onDragStart={(e) => on.drag(node, e)} onDragOver={(e) => on.over(node, open, e)} onDrop={on.drop} onDragEnd={on.letGo}
    >
      {full ? (
        <button type="button" className="de-twist" tabIndex={-1} aria-label={say(open ? 'collapse' : 'expand')} onClick={(e) => { e.stopPropagation(); on.toggle(node.id); }}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
      ) : <span className="de-twist" />}
      {node.clipBelow && <CornerDownRight size={12} className="de-row__clip" role="img" aria-label={say('clipBelowIt')} />}
      <NodeIcon node={node} />
      {node.mask && (
        <button
          type="button" className="de-mask-badge" tabIndex={-1} data-off={node.maskOff || undefined}
          title={say(node.maskOff ? 'maskIsOff' : 'maskUse')} aria-label={say(node.maskOff ? 'maskIsOff' : 'maskUse')} aria-pressed={!node.maskOff}
          onClick={(e) => { e.stopPropagation(); on.patch(node.id, { maskOff: !node.maskOff || undefined }); }}
        >
          <MaskIcon light={node.maskMode === 'luminance'} inverted={!!node.maskInvert} />
        </button>
      )}
      <EditableName plain value={layerName(node)} label={say('rename')} editing={editing} onEditing={(yes) => on.rename(yes ? node.id : null)} onSave={(name) => on.patch(node.id, { name })} />
      {node.slot && (
        <span className={`de-slot-pill${node.slotOverridden ? ' is-custom' : ''}`} title={say(node.slotOverridden ? 'slotCustomized' : 'slot')}>
          {say('slot')}
        </span>
      )}
      <span className="de-row__tools">
        <IconButton
          label={say(node.locked ? 'unlock' : 'lock')} tabIndex={-1} data-on={held || undefined}
          onClick={(e) => { e.stopPropagation(); on.patch(node.id, { locked: !node.locked }); }}
        >{held ? <Lock size={13} /> : <LockOpen size={13} />}</IconButton>
        <IconButton
          label={say(node.visible ? 'hide' : 'show')} tabIndex={-1} data-on={!node.visible || undefined}
          onClick={(e) => { e.stopPropagation(); on.patch(node.id, { visible: !node.visible, ...(node.tokenRefs?.visible ? { tokenRefs: { ...node.tokenRefs, visible: undefined } } : {}) }); }}
        >{node.visible ? <Eye size={13} /> : <EyeOff size={13} />}</IconButton>
      </span>
    </div>
  );
});

interface Props {
  actions: Actions;
  renaming: string | null;
  onRenaming: (id: string | null) => void;
  finding: boolean;
  onFinding: (on: boolean) => void;
  onMenu: (x: number, y: number) => void;
}

export function LayersPanel({ actions, renaming, onRenaming, finding, onFinding, onMenu }: Props) {
  const say = useSay();
  const { editor } = actions;
  const { store } = editor;
  const nodes = useStore(store, (s) => s.doc.nodes);
  const pageId = useStore(store, (s) => s.pageId);
  const selection = useStore(store, (s) => s.selection);
  const hover = useStore(store, (s) => s.hover);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [drop, setDrop] = useState<Drop | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  const fromTree = useRef(false);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const walk = (parent: string, depth: number, faded: boolean, held: boolean) => {
      // Front to back, except in auto layout, where the list reads like the design does.
      const kids = nodes[parent]?.layout ? childrenOf(nodes, parent) : [...childrenOf(nodes, parent)].reverse();
      for (const node of kids) {
        const full = hasChildren(node) && childrenOf(nodes, node.id).length > 0;
        const open = full && opened.has(node.id);
        const hidden = faded || !node.visible;
        const locked = held || node.locked;
        out.push({ node, depth, full, open, faded: hidden, held: locked });
        if (open) walk(node.id, depth + 1, hidden, locked);
      }
    };
    walk(pageId, 0, false, false);
    return out;
  }, [nodes, pageId, opened]);

  /** For every row: which one it is among its brothers, and how many there are. */
  const places = useMemo(() => {
    const sizes = new Map<string, number>();
    const at = new Map(rows.map(({ node }) => { const n = (sizes.get(node.parentId) ?? 0) + 1; sizes.set(node.parentId, n); return [node.id, n]; }));
    return new Map(rows.map(({ node }) => [node.id, [at.get(node.id)!, sizes.get(node.parentId)!] as const]));
  }, [rows]);

  /** Layers a mask is holding, so the list can show what belongs together. */
  const masked = useMemo(() => {
    const out = new Set<string>();
    for (const parent of new Set(rows.map((r) => r.node.parentId))) {
      const kids = childrenOf(nodes, parent);
      if (isPlainList(kids)) continue;
      for (const run of runsOf(kids)) if (run.kind === 'mask') run.content.forEach((n) => out.add(n.id));
    }
    return out;
  }, [rows, nodes]);

  useEffect(() => {
    const el = list.current!;
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight });
    const size = new ResizeObserver(measure);
    size.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { size.disconnect(); el.removeEventListener('scroll', measure); };
  }, []);

  // Picking something on the canvas unfolds the tree down to it.
  const last = selection.at(-1);
  const parent = last ? nodes[last]?.parentId : undefined;
  useEffect(() => {
    if (fromTree.current) { fromTree.current = false; return; }
    const parents = selection.flatMap((id) => ancestorsOf(editor.state.doc.nodes, id));
    setOpened((was) => (parents.every((p) => was.has(p)) ? was : new Set([...was, ...parents])));
  }, [selection, parent, editor]);
  const at = last ? rows.findIndex((r) => r.node.id === last) : -1;
  useEffect(() => {
    const el = list.current;
    if (!el || at < 0) return;
    const y = at * ROW;
    if (y < el.scrollTop || y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight / 2;
  }, [last, at]);

  const toggle = (id: string) => setOpened((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const choose = (id: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    fromTree.current = true;
    if (e.ctrlKey || e.metaKey) editor.select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
    else if (e.shiftKey && last) {
      const [a, b] = [rows.findIndex((r) => r.node.id === last), rows.findIndex((r) => r.node.id === id)].sort((p, q) => p - q);
      editor.select(rows.slice(Math.max(0, a), b + 1).map((r) => r.node.id));
    } else editor.select([id]);
  };

  const finishDrop = () => {
    if (!drop) return;
    const target = nodes[drop.id];
    setDrop(null);
    if (!target) return;
    const ids = editor.state.selection;
    if (ids.includes(target.id)) return;
    const into = drop.where === 'inside' || drop.where === 'first';
    editor.edit((e) => {
      // First in the list is the front of a frame, but the start of an auto layout.
      if (into) { reparent(e, ids, target.id, target.layout && drop.where === 'first' ? e.children(target.id).find((k) => !ids.includes(k.id))?.id ?? null : null); return; }
      const siblings = e.children(target.parentId).filter((n) => !ids.includes(n.id));
      const i = siblings.findIndex((n) => n.id === target.id);
      // The list normally runs front to back, so "below" a row means just behind it.
      const behind = nodes[target.parentId]?.layout ? 'above' : 'below';
      reparent(e, ids, target.parentId, drop.where === behind ? target.id : siblings[i + 1]?.id ?? null);
    });
    if (into) setOpened((was) => new Set([...was, target.id]));
  };

  // The list goes on scrolling while something is held near its edge, also when the pointer stays still.
  const scrolling = useRef({ by: 0, frame: 0 });
  const scrollBy = (by: number) => {
    const s = scrolling.current;
    s.by = by;
    if (!by || s.frame) return;
    const step = () => {
      s.frame = 0;
      if (!s.by || !list.current) return;
      list.current.scrollTop += s.by;
      s.frame = requestAnimationFrame(step);
    };
    s.frame = requestAnimationFrame(step);
  };
  useEffect(() => { const s = scrolling.current; return () => { s.by = 0; cancelAnimationFrame(s.frame); s.frame = 0; }; }, []);
  const letGo = () => { scrollBy(0); setDrop(null); };

  const onKey = (e: React.KeyboardEvent) => {
    if (!rows.length || e.target instanceof HTMLInputElement) return;
    // A button in a row that was just clicked works with its own Enter and Space.
    if (e.target !== e.currentTarget && (e.key === 'Enter' || e.key === ' ')) return;
    const row = rows[at] as Row | undefined;
    const go = (i: number, extend = false) => {
      e.preventDefault();
      const to = Math.min(rows.length - 1, Math.max(0, i));
      const from = extend ? rows.findIndex((r) => r.node.id === selection[0]) : -1;
      fromTree.current = true;
      // The one the keys are on comes last, so going back lets go of rows again.
      const ids = from < 0 ? [rows[to].node.id] : (from <= to ? rows.slice(from, to + 1) : rows.slice(to, from + 1).reverse()).map((r) => r.node.id);
      editor.select(ids);
    };
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') go(at < 0 ? (e.key === 'ArrowDown' ? 0 : rows.length - 1) : at + (e.key === 'ArrowDown' ? 1 : -1), e.shiftKey);
    else if (e.key === 'Home') go(0, e.shiftKey);
    else if (e.key === 'End') go(rows.length - 1, e.shiftKey);
    else if (!row) return;
    else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (row.full && !row.open) toggle(row.node.id);
      else if (row.open) go(at + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (row.open) toggle(row.node.id);
      else if (nodes[row.node.parentId]) go(rows.findIndex((r) => r.node.id === row.node.parentId));
    } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onRenaming(row.node.id); }
    else if (e.key === ' ') {
      e.preventDefault();
      actions.toggleHidden();
      const now = editor.state.doc.nodes[row.node.id];
      announce(say(now.visible ? 'nowShown' : 'nowHidden', { name: selection.length > 1 ? say('pickedMany', { count: selection.length }) : layerName(now) }));
    }
  };

  const picks = useMemo(() => new Set(selection), [selection]);
  // One object for all rows that never changes, so a row is only drawn again when something about that row did.
  const now = useRef<RowActions>(null!);
  now.current = {
    click: (node, at, e) => {
      if (e.altKey) {
        // Alt+click on the line between two layers clips the upper one to the lower one.
        const r = e.currentTarget.getBoundingClientRect();
        const above = (e.clientY - r.top) / r.height < 0.5 ? rows[at - 1]?.node : node;
        if (above && above.parentId === node.parentId) actions.clipBelow(above.id);
        return;
      }
      choose(node.id, e);
    },
    menu: (node, e) => {
      e.preventDefault();
      if (!picks.has(node.id)) choose(node.id, NO_KEYS);
      onMenu(e.clientX, e.clientY);
    },
    hover: (id) => editor.set({ hover: id }),
    drag: (node, e) => {
      if (!picks.has(node.id)) choose(node.id, NO_KEYS);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-beruang-layer', node.id);
    },
    over: (node, open, e) => {
      if (!e.dataTransfer.types.includes('application/x-beruang-layer')) return;
      e.preventDefault();
      if (picks.has(node.id)) { setDrop(null); return; }
      const r = e.currentTarget.getBoundingClientRect();
      const part = (e.clientY - r.top) / r.height;
      const takes = hasChildren(node) && canAcceptChildren(nodes, node.id);
      // Into a frame only over the middle of its row; the edges are for the lines between rows.
      const where = takes && part > 0.3 && part < 0.7 ? 'inside' : part < 0.5 ? 'above' : takes && open ? 'first' : 'below';
      if (drop?.id !== node.id || drop.where !== where) setDrop({ id: node.id, where });
    },
    drop: (e) => { e.preventDefault(); scrollBy(0); finishDrop(); },
    letGo,
    toggle,
    rename: onRenaming,
    patch: actions.patchOne,
  };
  const [on] = useState<RowActions>(() => ({
    click: (...a) => now.current.click(...a), menu: (...a) => now.current.menu(...a), hover: (...a) => now.current.hover(...a), drag: (...a) => now.current.drag(...a), over: (...a) => now.current.over(...a),
    drop: (...a) => now.current.drop(...a), letGo: () => now.current.letGo(), toggle: (...a) => now.current.toggle(...a), rename: (...a) => now.current.rename(...a), patch: (...a) => now.current.patch(...a),
  }));

  const first = Math.max(0, Math.floor(view.top / ROW) - 6);
  const shown = rows.slice(first, first + Math.ceil(view.height / ROW) + 12);

  return (
    <>
      <Pages actions={actions} />
      <Components actions={actions} />
      <div className="de-layers">
        <header>
          <h3 id="de-layers-title">{say('layers')}</h3>
          <IconButton label={say('find')} hint="Ctrl+F" on={finding} onClick={() => onFinding(!finding)}><Search size={14} /></IconButton>
        </header>
        <p id="de-layers-keys" className="sr-only">{say('treeKeys')}</p>
        {finding && <Find actions={actions} onClose={() => onFinding(false)} />}
        <div
          ref={list} className="de-tree" role="tree" aria-labelledby="de-layers-title" aria-multiselectable="true" tabIndex={0}
          aria-activedescendant={at >= 0 ? `de-row-${last}` : undefined} aria-describedby="de-layers-keys"
          onKeyDown={onKey}
          onContextMenu={(e) => {
            // The menu key asks for the layer that is picked, not for a spot.
            const row = at >= 0 && e.target === e.currentTarget ? document.getElementById(`de-row-${last}`)?.getBoundingClientRect() : null;
            if (row) { e.preventDefault(); onMenu(row.left + 24, row.bottom); }
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('application/x-beruang-layer')) return;
            const r = e.currentTarget.getBoundingClientRect();
            const [up, down] = [EDGE - (e.clientY - r.top), EDGE - (r.bottom - e.clientY)];
            scrollBy(up > 0 ? -Math.ceil(up / 3) : down > 0 ? Math.ceil(down / 3) : 0);
          }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) letGo(); }}
        >
          {!rows.length && <p className="de-hint">{say('noLayers')}</p>}
          <div style={{ height: rows.length * ROW, position: 'relative' }}>
            {shown.map(({ node, depth, full, open, faded, held }, i) => (
              <LayerRow
                key={node.id} node={node} depth={depth} full={full} open={open} faded={faded} held={held} at={first + i} say={say} on={on}
                picked={picks.has(node.id)} hover={hover === node.id} editing={renaming === node.id} masked={masked.has(node.id)} mine={node.component || !!instanceRoot(nodes, node.id)}
                drop={drop?.id === node.id ? drop.where : undefined} place={places.get(node.id)![0]} brothers={places.get(node.id)![1]}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function Pages({ actions }: { actions: Actions }) {
  const say = useSay();
  const { editor } = actions;
  const pages = useStore(editor.store, (s) => s.doc.pages);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const sorted = sortedPages({ pages });
  return (
    <div className="de-pages">
      <header>
        <h3>{say('pages')}</h3>
        <IconButton
          label={say('addPage')}
          onClick={() => {
            let id = '';
            editor.edit((e) => { id = addPage(e, `${say('page')} ${sorted.length + 1}`); });
            editor.openPage(id);
          }}
        ><Plus size={15} /></IconButton>
      </header>
      <ul>
        {sorted.map((p) => (
          <li key={p.id} className="de-page" aria-current={p.id === pageId ? 'page' : undefined}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id: p.id }); }}>
            {renaming === p.id ? (
              <EditableName value={p.name} label={say('renamePage')} editing onEditing={(on) => setRenaming(on ? p.id : null)}
                onSave={(name) => editor.edit((e) => e.patchPage(p.id, { name }))} />
            ) : (
              <button type="button" onClick={() => editor.openPage(p.id)} onDoubleClick={() => setRenaming(p.id)}>{p.name}</button>
            )}
          </li>
        ))}
      </ul>
      {menu && (
        <Menu x={menu.x} y={menu.y} label={say('pages')} onClose={() => setMenu(null)} items={[
          { label: say('renamePage'), run: () => setRenaming(menu.id) },
          { label: say('deletePage'), danger: true, disabled: sorted.length < 2, run: () => editor.edit((e) => removePage(e, menu.id)) },
        ]} />
      )}
    </div>
  );
}

/** Every component in the file; a click adds an instance. */
function Components({ actions }: { actions: Actions }) {
  const say = useSay();
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  // A set of versions is one entry; which version is picked after placing it.
  const all = useMemo(() => Object.values(nodes)
    .filter((n) => n.variantSet ? childrenOf(nodes, n.id).length > 0 : n.component && !nodes[n.parentId]?.variantSet).sort((a, b) => a.name.localeCompare(b.name)), [nodes]);
  if (!all.length) return null;
  return (
    <div className="de-pages de-components">
      <header><h3>{say('components')}</h3></header>
      <ul>
        {all.map((n) => (
          <li key={n.id} className="de-page">
            <button type="button" title={say('insertComponent', { name: n.name })} onClick={() => { actions.insertInstance(n.variantSet ? childrenOf(nodes, n.id)[0].id : n.id); focusCanvas(); }}>
              <Component size={13} aria-hidden="true" /><span>{shownName(n.name)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MOST = 60;

/** Finds layers by name or words on every page, and swaps text, colors, or fonts across the file. */
function Find({ actions, onClose }: { actions: Actions; onClose: () => void }) {
  const say = useSay();
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  const pages = useStore(actions.editor.store, (s) => s.doc.pages);
  const [mode, setMode] = useState<'text' | 'color' | 'font'>('text');
  const [query, setQuery] = useState('');
  const [by, setBy] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [close, setClose] = useState(prefs().findZoom);
  const field = useRef<HTMLInputElement>(null);

  const usedColors = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of Object.values(nodes)) {
      for (const p of [...n.fills, ...n.strokes]) {
        if (p.type === 'solid' && !p.style) {
          const hex = p.color.toUpperCase();
          map.set(hex, (map.get(hex) ?? 0) + 1);
        }
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [nodes]);

  const usedFonts = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of Object.values(nodes)) {
      if (n.type === 'text' && n.textStyle) {
        const fam = n.textStyle.fontFamily;
        map.set(fam, (map.get(fam) ?? 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [nodes]);

  const [fromColor, setFromColor] = useState('');
  const [toColor, setToColor] = useState('#2653F5');
  const [fromFont, setFromFont] = useState('');
  const [toFont, setToFont] = useState(FONTS[0]?.name ?? 'Inter');

  const words = query.trim().toLowerCase();
  const found = useMemo(() => (words ? Object.values(nodes).filter((n) => n.name.toLowerCase().includes(words) || layerName(n).toLowerCase().includes(words) || n.text?.toLowerCase().includes(words)) : []), [nodes, words]);
  const inText = found.some((n) => n.text?.toLowerCase().includes(words));

  return (
    <div className="de-find" role="search" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); focusCanvas(); } }}>
      <div className="de-tabs" role="tablist">
        {(['text', 'color', 'font'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-pressed={mode === tab}
            aria-selected={mode === tab}
            onClick={() => { setMode(tab); setDone(null); }}
          >
            {say(tab === 'text' ? 'findLayers' : tab === 'color' ? 'findColors' : 'findFonts')}
          </button>
        ))}
      </div>
      {mode === 'text' && (
        <>
          <input ref={field} className="de-hex" type="search" autoFocus aria-label={say('find')} placeholder={say('findHint')} value={query} onChange={(e) => { setQuery(e.target.value); setDone(null); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) actions.editor.reveal(found[0].id, close); }} />
          {inText && (
            <div className="de-with-button">
              <input className="de-hex" type="text" aria-label={say('replaceWith')} placeholder={say('replaceWith')} value={by} onChange={(e) => setBy(e.target.value)} />
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setDone(say('replaced', { count: actions.replaceText(query.trim(), by) })); field.current?.focus(); }}>{say('replaceAll')}</button>
            </div>
          )}
          <p className="de-hint" role="status">{done ?? (words ? say('foundCount', { count: found.length }) : '')}</p>
          {found.length > 0 && <label className="de-check"><input type="checkbox" checked={close} onChange={(e) => { setClose(e.target.checked); setPrefs({ findZoom: e.target.checked }); }} />{say('findZoom')}</label>}
          {found.length > 0 && (
            <ul>
              {found.slice(0, MOST).map((n) => (
                <li key={n.id} className="de-page">
                  <button type="button" title={pages[pageOf(nodes, n.id)]?.name} onClick={() => actions.editor.reveal(n.id, close)}><NodeIcon node={n} /><span>{layerName(n)}</span></button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {mode === 'color' && (
        <>
          <div className="de-find-swap">
            <select className="de-hex" aria-label={say('findColors')} value={fromColor || (usedColors[0]?.[0] ?? '')} onChange={(e) => setFromColor(e.target.value)}>
              {usedColors.map(([hex, count]) => <option key={hex} value={hex}>{hex} ({count})</option>)}
            </select>
            <input className="de-hex" type="color" aria-label={say('replaceWith')} value={toColor} onChange={(e) => setToColor(e.target.value.toUpperCase())} />
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={!usedColors.length}
              onClick={() => {
                const src = fromColor || usedColors[0]?.[0];
                if (!src) return;
                const count = actions.replaceColor(src, toColor);
                setDone(say('replacedLayers', { count }));
              }}
            >
              {say('replaceAll')}
            </button>
          </div>
          {done && <p className="de-hint" role="status">{done}</p>}
        </>
      )}
      {mode === 'font' && (
        <>
          <div className="de-find-swap">
            <select className="de-hex" aria-label={say('findFonts')} value={fromFont || (usedFonts[0]?.[0] ?? '')} onChange={(e) => setFromFont(e.target.value)}>
              {usedFonts.map(([fam, count]) => <option key={fam} value={fam}>{fam} ({count})</option>)}
            </select>
            <FontPicker label={say('replaceWith')} value={toFont} onChange={setToFont} />
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={!usedFonts.length}
              onClick={() => {
                const src = fromFont || usedFonts[0]?.[0];
                if (!src) return;
                const count = actions.replaceFont(src, toFont);
                setDone(say('replacedLayers', { count }));
              }}
            >
              {say('replaceAll')}
            </button>
          </div>
          {done && <p className="de-hint" role="status">{done}</p>}
        </>
      )}
    </div>
  );
}
