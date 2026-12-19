import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import { Screen, type Engine } from '../engine/engine';
import { fontAlias, hasItalic } from '../engine/fonts';
import { worldMatrix } from '../model/document';
import { multiply } from '../model/geometry';
import { drawOverlay } from './drawOverlay';
import { cameraMatrix, PointerTools, type Pointer } from './pointer';

interface Props {
  editor: Editor;
  engine: Engine;
  label: string;
  onContextMenu: (x: number, y: number) => void;
  onDropFiles: (files: File[], at: { x: number; y: number }) => void;
}

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable=true]');

export function DesignCanvas({ editor, engine, label, onContextMenu, onDropFiles }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onContextMenu, onDropFiles });
  callbacks.current = { onContextMenu, onDropFiles };

  useEffect(() => {
    const el = host.current!;
    // Made by hand: a canvas can only ever belong to one drawing context.
    const sceneEl = document.createElement('canvas');
    const overlayEl = document.createElement('canvas');
    sceneEl.className = 'de-scene';
    overlayEl.className = 'de-overlay';
    el.prepend(sceneEl, overlayEl);
    const pen = overlayEl.getContext('2d')!;
    let sceneDirty = true;
    let frame = 0;
    const schedule = () => { frame ||= requestAnimationFrame(paint); };
    const repaint = () => { sceneDirty = true; schedule(); };
    const screen = new Screen(engine, sceneEl, repaint);
    const tools = new PointerTools(editor, schedule);

    const paint = () => {
      frame = 0;
      const s = editor.state;
      const dpr = window.devicePixelRatio || 1;
      if (sceneDirty) {
        sceneDirty = false;
        screen.draw((c) => engine.drawPage(c, s.doc, s.pageId, s.camera, s.viewport.width, s.viewport.height, dpr, s.editingText));
      }
      drawOverlay(pen, editor, tools.overlay, dpr, tools.active, tools.pen.view());
    };

    const resize = () => {
      const { width, height } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const first = !editor.state.viewport.width;
      screen.resize(width * dpr, height * dpr);
      overlayEl.width = Math.round(width * dpr);
      overlayEl.height = Math.round(height * dpr);
      editor.set({ viewport: { width, height } });
      if (first) editor.zoomToFit();
      sceneDirty = true;
      // Paint now: resizing just blanked the canvas, and waiting a frame would flash.
      if (frame) cancelAnimationFrame(frame);
      paint();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    engine.onAssets = (kind) => {
      if (kind === 'font') editor.refitText();
      repaint();
    };
    let swept = editor.state.doc;
    const stop = editor.store.subscribe((s, old) => {
      // Picking another tool leaves the path as it is.
      if (old.tool === 'pen' && s.tool !== 'pen' && tools.pen.drawing) tools.pen.leave();
      if (s.doc !== old.doc || s.camera !== old.camera || s.pageId !== old.pageId || s.editingText !== old.editingText) sceneDirty = true;
      if (s.doc.nodes !== swept.nodes && !s.busy) { engine.sweep(s.doc); swept = s.doc; }
      schedule();
    });

    // ---- pointers
    const at = (e: MouseEvent): Pointer => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey };
    };
    const touches = new Map<number, Pointer>();
    let pinch: { distance: number; x: number; y: number } | null = null;
    let lastDown = { time: 0, x: 0, y: 0 };
    const setCursor = (p: Pointer, touch = false) => { el.style.cursor = tools.cursor(p, touch); };

    const onDown = (e: PointerEvent) => {
      if (isTyping(e.target)) return;
      e.preventDefault();
      const p = at(e);
      // Leaves any field in the panels, which also saves what was typed there.
      if (document.activeElement instanceof HTMLElement && document.activeElement !== el) document.activeElement.blur();
      el.focus({ preventScroll: true });
      if (e.button === 2) {
        const id = tools.pick(p);
        if (id && !editor.state.selection.includes(id)) editor.select([id]);
        if (!id) editor.select([]);
        return;
      }
      el.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, p);
        if (touches.size === 2) {
          tools.cancel();
          const [a, b] = [...touches.values()];
          pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          return;
        }
      }
      if (tools.active) return;
      const double = e.button === 0 && e.timeStamp - lastDown.time < 400 && Math.hypot(p.x - lastDown.x, p.y - lastDown.y) < 6;
      lastDown = { time: double ? 0 : e.timeStamp, x: p.x, y: p.y };
      tools.start(p, { pan: e.button === 1, double, touch: e.pointerType === 'touch' });
      setCursor(p);
    };
    // Several moves can arrive per frame; only the newest one matters.
    let queued: Pointer | null = null;
    let queue = 0;
    const flush = () => {
      if (queue) cancelAnimationFrame(queue);
      queue = 0;
      if (queued) tools.move(queued);
      queued = null;
    };
    const onMove = (e: PointerEvent) => {
      const p = at(e);
      if (touches.has(e.pointerId)) touches.set(e.pointerId, p);
      if (pinch && touches.size === 2) {
        const [a, b] = [...touches.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const x = (a.x + b.x) / 2;
        const y = (a.y + b.y) / 2;
        editor.pan(x - pinch.x, y - pinch.y);
        editor.zoomAt(x, y, editor.state.camera.zoom * (distance / Math.max(1, pinch.distance)));
        pinch = { distance, x, y };
        return;
      }
      if (tools.active) {
        queued = p;
        queue ||= requestAnimationFrame(flush);
      } else if (e.pointerType !== 'touch' && !isTyping(e.target)) {
        tools.hover(p);
        setCursor(p);
      }
    };
    const onUp = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (pinch) { if (!touches.size) pinch = null; return; }
      flush();
      tools.end(at(e));
      setCursor(at(e));
    };
    const onLost = (e: PointerEvent) => {
      touches.delete(e.pointerId);
      if (!touches.size) pinch = null;
      queued = null;
      tools.cancel();
    };
    const onLeave = () => { if (!tools.active) editor.set({ hover: null }); };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const p = at(e);
        editor.zoomAt(p.x, p.y, editor.state.camera.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.008));
      } else {
        const sideways = e.shiftKey && !e.deltaX;
        editor.pan(-(sideways ? e.deltaY : e.deltaX) * unit, sideways ? 0 : -e.deltaY * unit);
      }
    };
    const onMenu = (e: MouseEvent) => {
      if (isTyping(e.target)) return;
      e.preventDefault();
      callbacks.current.onContextMenu(e.clientX, e.clientY);
    };
    const onDrag = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      callbacks.current.onDropFiles(files, tools.toPage(at(e)));
    };
    const onKey = (e: KeyboardEvent) => {
      const down = e.type === 'keydown';
      if (e.key === ' ' && !isTyping(e.target) && !(e.target as HTMLElement).closest?.('button')) {
        e.preventDefault();
        tools.space = down;
        el.style.cursor = down ? 'grab' : 'default';
      }
      if (e.key === 'Escape' && down && tools.active) {
        e.stopImmediatePropagation();
        tools.cancel();
      }
      // Keys that belong to the path being drawn or edited come before the layer shortcuts.
      if (down && !isTyping(e.target) && !document.querySelector('dialog[open], [role=menu]')) {
        const drawing = editor.state.tool === 'pen';
        const editing = !!editor.state.editingVector;
        const take = () => { e.preventDefault(); e.stopImmediatePropagation(); schedule(); };
        if ((e.key === 'Escape' || e.key === 'Enter') && drawing) { take(); tools.pen.finish(); }
        else if ((e.key === 'Escape' || e.key === 'Enter') && editing) { take(); editor.set({ editingVector: null }); }
        else if ((e.key === 'Delete' || e.key === 'Backspace') && editing) { take(); tools.pen.deletePoint(); }
      }
      if (e.key === 'Alt' && el.matches(':hover')) e.preventDefault(); // Or Windows focuses the browser menu.
      if (['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) tools.modifiers({ shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey });
    };
    const onBlur = () => { tools.space = false; };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onLost);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onMenu);
    el.addEventListener('dragover', onDrag);
    el.addEventListener('drop', onDrop);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      stop();
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(queue);
      engine.onAssets = () => {};
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onLost);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('contextmenu', onMenu);
      el.removeEventListener('dragover', onDrag);
      el.removeEventListener('drop', onDrop);
      screen.dispose();
      sceneEl.remove();
      overlayEl.remove();
    };
  }, [editor, engine]);

  return (
    <div ref={host} className="de-canvas" tabIndex={0} role="application" aria-label={label}>
      <TextBox editor={editor} />
    </div>
  );
}

/** A real text field laid exactly over the layer being typed in, so the cursor, selection and IME just work. */
function TextBox({ editor }: { editor: Editor }) {
  const id = useStore(editor.store, (s) => s.editingText);
  const node = useStore(editor.store, (s) => (s.editingText ? s.doc.nodes[s.editingText] : undefined));
  const nodes = useStore(editor.store, (s) => s.doc.nodes);
  const camera = useStore(editor.store, (s) => s.camera);
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (!id) return;
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.select();
    return () => {
      const n = editor.state.doc.nodes[id];
      if (n && !n.text?.trim()) editor.edit((e) => { e.remove(id); return []; });
    };
  }, [id, editor]);

  if (!id || !node?.textStyle) return null;
  const s = node.textStyle;
  const m = multiply(cameraMatrix(camera), worldMatrix(nodes, id));
  const fill = node.fills.find((f) => f.visible);
  const single = node.textResize === 'auto-width';
  const lines = (node.height / (s.fontSize * s.lineHeight)) || 1;
  const free = single ? 0 : Math.max(0, node.height - Math.round(lines) * s.fontSize * s.lineHeight);
  // Room for the caret and the next letter before the layer has been measured again.
  const extra = single ? s.fontSize : 0;
  const shift = { left: 0, center: extra / 2, right: extra }[s.align];
  return (
    <textarea
      ref={ref}
      className="de-textbox"
      aria-label={node.name}
      value={node.text}
      spellCheck={false}
      wrap={single ? 'off' : 'soft'}
      style={{
        transform: `matrix(${m.join(',')}) translate(${-shift}px, ${free * { top: 0, middle: 0.5, bottom: 1 }[s.verticalAlign]}px)`,
        width: node.width + extra, height: Math.max(node.height, s.fontSize * s.lineHeight),
        fontFamily: `"${fontAlias(s.fontFamily, s.italic && hasItalic(s.fontFamily))}", "${fontAlias('Inter', false)}", sans-serif`,
        fontWeight: s.fontWeight, fontSize: s.fontSize, lineHeight: s.lineHeight, letterSpacing: s.letterSpacing,
        textAlign: s.align, textDecoration: s.decoration, whiteSpace: single ? 'pre' : 'pre-wrap',
        color: fill?.type === 'solid' ? fill.color : '#16161A',
      }}
      onChange={(e) => {
        const text = e.target.value;
        editor.edit((edit) => edit.patch(id, { text }), `text:${id}`);
      }}
      onBlur={() => editor.set({ editingText: null })}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          (e.currentTarget.closest('.de-canvas') as HTMLElement | null)?.focus();
        }
      }}
    />
  );
}
