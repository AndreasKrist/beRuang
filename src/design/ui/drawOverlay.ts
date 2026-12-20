import type { Editor } from '../editorStore';
import { instanceRoot } from '../model/components';
import { columnsOf } from '../model/snap';
import { childrenOf, pageOf, worldBounds, worldMatrix } from '../model/document';
import { applyTo, corners, multiply, round, type Matrix } from '../model/geometry';
import type { Point, Rect } from '../model/types';
import type { PenView } from './pen';
import { segmentsOf } from '../model/vector';
import { placeSizeBadge } from './badgeLayout';
import { cameraMatrix, selectionBox, type Overlay } from './pointer';

const ACCENT = '#2653F5';
/** Components and everything in an instance. */
const COMPONENT = '#0B8A5A';
const GUIDE = '#EC3D96';
const FONT = '600 11px "Studio Sans", "Plus Jakarta Sans", system-ui, sans-serif';

function trace(c: CanvasRenderingContext2D, pts: Point[]): void {
  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
  c.closePath();
}

function badge(c: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
  c.font = FONT;
  const w = c.measureText(text).width + 12;
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(Math.round(x - w / 2), Math.round(y), w, 18, 4);
  c.fill();
  c.fillStyle = '#FFFFFF';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, Math.round(x), Math.round(y) + 9.5);
}

/** Selection, handles, guides and frame names. Drawn apart from the design so hovering never repaints it. */
export function drawOverlay(
  c: CanvasRenderingContext2D,
  editor: Editor,
  overlay: Overlay,
  dpr: number,
  gesture: boolean,
  penView: PenView | null,
  cropView: { image: Point[]; frame: Point[] } | null,
  toolbarRect: Rect | null = null
): void {
  const { doc, pageId, selection, hover, camera, viewport, editingText, panelsHidden, tool } = editor.state;
  const { nodes } = doc;
  const cam = cameraMatrix(camera);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, viewport.width, viewport.height);
  const tint = (id: string) => (nodes[id]?.component || instanceRoot(nodes, id) ? COMPONENT : ACCENT);
  const outline = (id: string): Point[] => {
    const n = nodes[id];
    const m: Matrix = multiply(cam, worldMatrix(nodes, id));
    return corners({ x: 0, y: 0, width: n.width, height: n.height }).map((p) => applyTo(m, p));
  };
  const screen = (r: Rect): Rect => {
    const p = applyTo(cam, r);
    return { x: p.x, y: p.y, width: r.width * camera.zoom, height: r.height * camera.zoom };
  };

  // Names above top-level frames.
  overlay.labels = [];
  if (!panelsHidden) {
    c.font = FONT;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    const page = parseInt(doc.pages[pageId].background.slice(1, 7), 16);
    const bright = (((page >> 16) & 255) * 3 + ((page >> 8) & 255) * 6 + (page & 255)) / 10 > 120;
    for (const n of childrenOf(nodes, pageId)) {
      if (n.type !== 'frame' || !n.visible) continue;
      const b = screen(worldBounds(nodes, n.id));
      if (b.width < 24 || b.x > viewport.width || b.y - 20 > viewport.height || b.x + b.width < 0 || b.y + b.height < 0) continue;
      let name = n.name;
      while (name.length > 1 && c.measureText(name).width > b.width) name = name.slice(0, -2).trimEnd() + '…';
      const on = selection.includes(n.id) || hover === n.id;
      c.fillStyle = on ? (bright ? ACCENT : '#9DB4FF') : bright ? 'rgba(22,22,26,0.62)' : 'rgba(255,255,255,0.7)';
      c.fillText(name, Math.round(b.x), Math.round(b.y) - 7);
      overlay.labels.push({ id: n.id, rect: { x: b.x, y: b.y - 21, width: c.measureText(name).width + 4, height: 19 } });
    }
  }

  // Column grids
  for (const n of Object.values(nodes)) {
    if (!n.grid || !n.visible || pageOf(nodes, n.id) !== pageId) continue;
    const m = multiply(cam, worldMatrix(nodes, n.id));
    c.save();
    c.transform(...m);
    c.fillStyle = 'rgba(236,61,150,0.09)';
    for (const r of columnsOf(n)) c.fillRect(r.x, 0, r.width, n.height);
    c.restore();
  }

  c.lineJoin = 'miter';
  if (overlay.target && nodes[overlay.target]) {
    trace(c, outline(overlay.target));
    c.strokeStyle = ACCENT;
    c.lineWidth = 2;
    c.stroke();
  }
  if (hover && !cropView && nodes[hover] && !selection.includes(hover) && !gesture) {
    trace(c, outline(hover));
    c.strokeStyle = tint(hover);
    c.lineWidth = 2;
    c.stroke();
  }

  const pen = penView;
  const box = editor.state.editingVector || pen || cropView ? null : selectionBox(editor);
  if (box && !(gesture && overlay.marquee === null && overlay.guides.length > 0 && selection.length > 20)) {
    c.lineWidth = 1;
    for (const id of selection) {
      if (!nodes[id]) continue;
      c.strokeStyle = tint(id);
      trace(c, outline(id));
      c.stroke();
    }
    const m = multiply(cam, box.m);
    const pts = corners({ x: 0, y: 0, width: box.width, height: box.height }).map((p) => applyTo(m, p));
    const color = box.node ? tint(box.node.id) : ACCENT;
    c.strokeStyle = color;
    if (!box.node) { trace(c, pts); c.stroke(); }
    if (!editingText && tool === 'select' && !overlay.marquee) {
      const line = box.node?.type === 'line';
      const compact = viewport.width <= 860;
      const hs = compact ? 4.5 : 3.5;
      c.fillStyle = '#FFFFFF';
      c.lineWidth = 1.25;
      for (const p of line ? pts.slice(0, 2) : pts) {
        c.save();
        c.translate(p.x, p.y);
        c.rotate((box.rotation * Math.PI) / 180);
        c.beginPath();
        if (line) c.arc(0, 0, compact ? 5 : 4, 0, Math.PI * 2); else c.rect(-hs, -hs, hs * 2, hs * 2);
        c.fill();
        c.stroke();
        c.restore();
      }
    }
    if (!editingText && !overlay.marquee) {
      const text = overlay.badge ?? (box.node?.type === 'line' ? `${round(box.width)}` : `${round(box.width)} × ${round(box.height)}`);
      c.font = FONT;
      const badgeWidth = c.measureText(text).width + 12;
      const pos = placeSizeBadge(pts, badgeWidth, viewport, toolbarRect);
      badge(c, text, pos.x, pos.y, color);
    }
  }

  // Distances to whatever is under the pointer while Alt is held.
  if (overlay.measure && !gesture && box && selection.length) {
    const own = screen(selection.map((id) => worldBounds(nodes, id)).reduce((a, b) => {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
    }));
    const other = hover && !selection.includes(hover) ? hover : nodes[selection[0]]?.parentId;
    if (other && nodes[other]) drawDistances(c, own, screen(worldBounds(nodes, other)), camera.zoom);
  }

  c.strokeStyle = GUIDE;
  c.lineWidth = 1;
  for (const g of overlay.guides) {
    const a = applyTo(cam, g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at });
    const b = applyTo(cam, g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
    line(c, a, b);
  }
  for (const g of overlay.gaps) {
    const a = applyTo(cam, g.axis === 'x' ? { x: g.from, y: g.at } : { x: g.at, y: g.from });
    const b = applyTo(cam, g.axis === 'x' ? { x: g.to, y: g.at } : { x: g.at, y: g.to });
    line(c, a, b);
    badge(c, `${round(g.to - g.from)}`, (a.x + b.x) / 2, (a.y + b.y) / 2 - 9, GUIDE);
  }

  if (pen) drawPen(c, pen, cam);
  if (cropView) {
    const image = cropView.image.map((p) => applyTo(cam, p));
    const frame = cropView.frame.map((p) => applyTo(cam, p));
    c.strokeStyle = ACCENT;
    c.lineWidth = 1;
    trace(c, image);
    c.stroke();
    c.fillStyle = '#FFFFFF';
    for (const p of image) { c.beginPath(); c.arc(p.x, p.y, 5, 0, Math.PI * 2); c.fill(); c.stroke(); }
    c.lineWidth = 2;
    trace(c, frame);
    c.stroke();
    for (const p of frame) { c.fillRect(p.x - 4, p.y - 4, 8, 8); c.strokeRect(p.x - 4, p.y - 4, 8, 8); }
  }

  if (overlay.marquee) {
    const r = screen(overlay.marquee);
    c.fillStyle = 'rgba(38,83,245,0.1)';
    c.strokeStyle = ACCENT;
    c.fillRect(r.x, r.y, r.width, r.height);
    c.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, r.width, r.height);
  }
}

function drawPen(c: CanvasRenderingContext2D, pen: PenView, cam: Matrix): void {
  const at = (p: Point) => applyTo(cam, p);
  const curve = (a: Point, b: Point, d: Point, e: Point) => {
    const [p, q, r, s] = [a, b, d, e].map(at);
    c.moveTo(p.x, p.y);
    c.bezierCurveTo(q.x, q.y, r.x, r.y, s.x, s.y);
  };
  c.strokeStyle = ACCENT;
  c.lineWidth = 1;
  c.beginPath();
  for (const path of pen.paths) for (const s of segmentsOf(path)) curve(...s);
  c.stroke();
  if (pen.next) {
    const { from, to } = pen.next;
    c.globalAlpha = 0.5;
    c.beginPath();
    curve(from, from.out ? { x: from.x + from.out.x, y: from.y + from.out.y } : from, to, to);
    c.stroke();
    c.globalAlpha = 1;
  }
  pen.paths.forEach((path, pi) => path.points.forEach((p, i) => {
    const on = pen.selected?.path === pi && pen.selected.index === i;
    const a = at(p);
    if (on) {
      for (const h of [p.in, p.out]) {
        if (!h) continue;
        const b = at({ x: p.x + h.x, y: p.y + h.y });
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        c.beginPath();
        c.arc(b.x, b.y, 3.5, 0, Math.PI * 2);
        c.fillStyle = '#FFFFFF';
        c.fill();
        c.stroke();
      }
    }
    const size = pen.closing && i === 0 ? 6 : 4;
    c.beginPath();
    if (p.in || p.out) c.arc(a.x, a.y, size, 0, Math.PI * 2); else c.rect(a.x - size + 0.5, a.y - size + 0.5, size * 2 - 1, size * 2 - 1);
    c.fillStyle = on ? ACCENT : '#FFFFFF';
    c.fill();
    c.stroke();
  }));
}

function line(c: CanvasRenderingContext2D, a: Point, b: Point): void {
  c.beginPath();
  c.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
  c.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
  c.stroke();
}

function drawDistances(c: CanvasRenderingContext2D, a: Rect, b: Rect, zoom: number): void {
  c.strokeStyle = GUIDE;
  c.lineWidth = 1;
  const show = (from: Point, to: Point) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length < 1) return;
    line(c, from, to);
    badge(c, `${round(length / zoom, 1)}`, (from.x + to.x) / 2, (from.y + to.y) / 2 - 9, GUIDE);
  };
  const ar = a.x + a.width;
  const br = b.x + b.width;
  const ab = a.y + a.height;
  const bb = b.y + b.height;
  const cx = a.x + a.width / 2;
  const cy = a.y + a.height / 2;
  if (ar <= b.x) show({ x: ar, y: cy }, { x: b.x, y: cy });
  else if (br <= a.x) show({ x: br, y: cy }, { x: a.x, y: cy });
  else { show({ x: b.x, y: cy }, { x: a.x, y: cy }); show({ x: ar, y: cy }, { x: br, y: cy }); }
  if (ab <= b.y) show({ x: cx, y: ab }, { x: cx, y: b.y });
  else if (bb <= a.y) show({ x: cx, y: bb }, { x: cx, y: a.y });
  else { show({ x: cx, y: b.y }, { x: cx, y: a.y }); show({ x: cx, y: ab }, { x: cx, y: bb }); }
}
