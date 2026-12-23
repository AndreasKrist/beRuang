import { printGuides } from '../model/units';
import { hasPoint } from '../model/points';
import { shownName } from '../strings';
import type { Editor } from '../editorStore';
import { instanceRoot } from '../model/components';
import { columnsOf } from '../model/snap';
import { childrenOf, pageOf, worldBounds, worldMatrix } from '../model/document';
import { applyTo, corners, multiply, round, type Matrix } from '../model/geometry';
import type { Point, Rect } from '../model/types';
import type { PenView } from './pen';
import { segmentsOf } from '../model/vector';
import { placeSizeBadge } from './badgeLayout';
import { connectorEndpoints, prototypeLinksOf } from '../model/prototype';
import { isBent, pagePoint } from '../model/warp';
import { warpHandles } from './warpTool';
import { boxCorners, cameraMatrix, gradientHandlesOf, RULER_SIZE, selectionBox, shownPivot, type Overlay } from './pointer';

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

/** Points along the box of a layer, close enough together to follow a bend. */
const edgeOf = ({ width: w, height: h }: { width: number; height: number }): Point[] => {
  const steps = 12;
  const side = (a: Point, b: Point) => Array.from({ length: steps }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }));
  const [p, q, r, s] = corners({ x: 0, y: 0, width: w, height: h });
  return [...side(p, q), ...side(q, r), ...side(r, s), ...side(s, p)];
};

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
  const { doc, pageId, selection, hover, camera, viewport, editingText, panelsHidden, tool, devMode, protoMode, editingGradient, showRulers } = editor.state;
  const { nodes } = doc;
  const cam = cameraMatrix(camera);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, viewport.width, viewport.height);
  const tint = (id: string) => (nodes[id]?.component || instanceRoot(nodes, id) ? COMPONENT : ACCENT);
  const outline = (id: string): Point[] => {
    const n = nodes[id];
    if (isBent(nodes, id)) return edgeOf(n).map((p) => applyTo(cam, pagePoint(nodes, id, p)));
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
      let name = shownName(n.name);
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

  // Margins, safe areas and bleed. Lines to work with, never part of an export.
  for (const n of Object.values(nodes)) {
    if (!n.print || !n.visible || pageOf(nodes, n.id) !== pageId) continue;
    const m = multiply(cam, worldMatrix(nodes, n.id));
    for (const { kind, rect: r } of printGuides(n)) {
      trace(c, [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }].map((p) => applyTo(m, p)));
      c.save();
      c.setLineDash(kind === 'bleed' ? [2, 3] : [5, 4]);
      c.strokeStyle = { margin: '#0092B3', safe: '#0B8A5A', bleed: '#D9361E' }[kind];
      c.lineWidth = 1;
      c.stroke();
      c.restore();
    }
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
    const pts = boxCorners(box).map((p) => applyTo(cam, p));
    const color = box.node ? tint(box.node.id) : ACCENT;
    c.strokeStyle = color;
    if (!box.node) { trace(c, pts); c.stroke(); }
    if (!devMode && !protoMode && !editingText && (tool === 'select' || tool === 'scale') && !overlay.marquee && !editor.state.editingWarp) {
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

  // What the others have selected, in their colors.
  for (const p of editor.state.peers) {
    if (p.pageId !== pageId) continue;
    c.strokeStyle = p.color;
    c.lineWidth = 1.5;
    for (const id of p.selection) if (nodes[id] && !selection.includes(id)) { trace(c, outline(id)); c.stroke(); }
  }

  const pivot = overlay.marquee ? null : shownPivot(editor);
  if (pivot) {
    const p = applyTo(cam, pivot.at);
    c.save();
    c.fillStyle = '#FFFFFF';
    c.strokeStyle = ACCENT;
    c.lineWidth = 1.5;
    c.beginPath(); c.arc(p.x, p.y, 5, 0, Math.PI * 2); c.fill(); c.stroke();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) line(c, { x: p.x + dx * 5, y: p.y + dy * 5 }, { x: p.x + dx * 10, y: p.y + dy * 10 });
    c.beginPath(); c.arc(p.x, p.y, 1.5, 0, Math.PI * 2); c.fillStyle = ACCENT; c.fill();
    c.restore();
  }
  if (overlay.area && tool === 'bucket') {
    c.beginPath();
    for (const path of overlay.area) {
      segmentsOf(path).forEach((s, i) => { const [p, q, r, e] = s.map((v) => applyTo(cam, v)); if (!i) c.moveTo(p.x, p.y); c.bezierCurveTo(q.x, q.y, r.x, r.y, e.x, e.y); });
      c.closePath();
    }
    c.globalAlpha = 0.35;
    c.fillStyle = editor.state.bucketColor;
    c.fill('evenodd');
    c.globalAlpha = 1;
    c.strokeStyle = ACCENT;
    c.lineWidth = 2;
    c.stroke();
  }
  if (overlay.spot && tool === 'scissors') {
    const p = applyTo(cam, overlay.spot);
    c.save();
    c.fillStyle = '#FFFFFF'; c.strokeStyle = GUIDE; c.lineWidth = 2;
    c.beginPath(); c.arc(p.x, p.y, 4.5, 0, Math.PI * 2); c.fill(); c.stroke();
    c.restore();
  }

  // Distances to whatever is under the pointer while Alt is held, or always in Inspect / Dev mode.
  if ((overlay.measure || devMode) && !gesture && box && selection.length) {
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

  const bend = warpHandles(editor);
  if (bend) {
    const { points, size } = bend;
    const at = points.map((p) => applyTo(cam, p));
    c.strokeStyle = ACCENT;
    c.lineWidth = 1;
    for (const wire of bend.lines) {
      c.beginPath();
      wire.map((p) => applyTo(cam, p)).forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke();
    }
    c.fillStyle = '#FFFFFF';
    c.lineWidth = 1.5;
    for (const p of at) { c.beginPath(); c.arc(p.x, p.y, size === 2 ? 6 : 5, 0, Math.PI * 2); c.fill(); c.stroke(); }
  }

  if (overlay.marquee) {
    const r = screen(overlay.marquee);
    c.fillStyle = 'rgba(38,83,245,0.1)';
    c.strokeStyle = ACCENT;
    c.fillRect(r.x, r.y, r.width, r.height);
    c.strokeRect(Math.round(r.x) + 0.5, Math.round(r.y) + 0.5, r.width, r.height);
  }

  if (overlay.pencil && overlay.pencil.length > 1) {
    c.save();
    c.strokeStyle = overlay.wide ? 'rgba(38, 83, 245, 0.35)' : ACCENT;
    c.lineWidth = overlay.wide ? overlay.wide * camera.zoom : 2;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    overlay.pencil.forEach((pt, i) => {
      const s = applyTo(cam, pt);
      if (i === 0) c.moveTo(s.x, s.y);
      else c.lineTo(s.x, s.y);
    });
    if (overlay.loop) { c.closePath(); c.fillStyle = 'rgba(38,83,245,0.1)'; c.fill(); c.lineWidth = 1; }
    c.stroke();
    c.restore();
  }

  if (showRulers && !panelsHidden) {
    drawRulersAndGuides(c, doc.pages[pageId]?.guides ?? [], camera, viewport, box);
  }

  if (protoMode) {
    drawPrototypeOverlay(c, doc, pageId, selection, cam, overlay.protoDrag);
  }

  if (editingGradient && !protoMode && !devMode) {
    const gn = nodes[editingGradient.nodeId];
    const fill = gn?.fills[editingGradient.fillIndex];
    if (gn && fill?.type === 'linear') {
      const h = gradientHandlesOf(gn, worldMatrix(nodes, gn.id), fill.angle);
      const a = applyTo(cam, h.start);
      const b = applyTo(cam, h.end);
      c.save();
      c.strokeStyle = ACCENT;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
      const firstCol = fill.stops[0]?.color.slice(0, 7) ?? '#FFFFFF';
      const lastCol = fill.stops[fill.stops.length - 1]?.color.slice(0, 7) ?? '#000000';
      for (const [pt, col] of [[a, firstCol], [b, lastCol]] as const) {
        c.beginPath();
        c.arc(pt.x, pt.y, 7, 0, Math.PI * 2);
        c.fillStyle = col;
        c.fill();
        c.lineWidth = 2.5;
        c.strokeStyle = '#FFFFFF';
        c.stroke();
        c.lineWidth = 1;
        c.strokeStyle = ACCENT;
        c.stroke();
      }
      c.restore();
    }
  }
}

function drawNoodle(c: CanvasRenderingContext2D, from: Point, to: Point, active: boolean): void {
  const dx = Math.max(40, Math.min(180, Math.abs(to.x - from.x) * 0.55));
  const dir = to.x >= from.x ? 1 : -1;
  c.save();
  c.strokeStyle = active ? ACCENT : 'rgba(38, 83, 245, 0.62)';
  c.lineWidth = active ? 2.5 : 1.75;
  c.beginPath();
  c.moveTo(from.x, from.y);
  c.bezierCurveTo(from.x + dx * dir, from.y, to.x - dx * dir, to.y, to.x, to.y);
  c.stroke();
  // Arrowhead
  const angle = Math.atan2(to.y - (to.y), to.x - (to.x - dx * dir));
  const head = 8;
  c.fillStyle = c.strokeStyle;
  c.beginPath();
  c.moveTo(to.x, to.y);
  c.lineTo(to.x - head * Math.cos(angle - 0.45), to.y - head * Math.sin(angle - 0.45));
  c.lineTo(to.x - head * Math.cos(angle + 0.45), to.y - head * Math.sin(angle + 0.45));
  c.closePath();
  c.fill();
  // Origin dot
  c.beginPath();
  c.arc(from.x, from.y, 3.5, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function drawPrototypeOverlay(
  c: CanvasRenderingContext2D,
  doc: Editor['state']['doc'],
  pageId: string,
  selection: string[],
  cam: Matrix,
  drag: Overlay['protoDrag'],
): void {
  const links = prototypeLinksOf(doc, pageId);
  for (const link of links) {
    const pts = connectorEndpoints(doc.nodes, link.fromId, link.targetFrameId);
    if (!pts) continue;
    drawNoodle(c, applyTo(cam, pts.from), applyTo(cam, pts.to), selection.includes(link.fromId));
  }
  if (drag) {
    drawNoodle(c, applyTo(cam, drag.from), applyTo(cam, drag.to), true);
  }
  // Draw draggable '+' port on the right edge of the selected layer
  if (selection.length === 1 && doc.nodes[selection[0]]) {
    const b = worldBounds(doc.nodes, selection[0]);
    const port = applyTo(cam, { x: b.x + b.width, y: b.y + b.height / 2 });
    c.save();
    c.beginPath();
    c.arc(port.x, port.y, 7.5, 0, Math.PI * 2);
    c.fillStyle = ACCENT;
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = '#FFFFFF';
    c.stroke();
    c.strokeStyle = '#FFFFFF';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(port.x - 3.5, port.y);
    c.lineTo(port.x + 3.5, port.y);
    c.moveTo(port.x, port.y - 3.5);
    c.lineTo(port.x, port.y + 3.5);
    c.stroke();
    c.restore();
  }
}

function drawRulersAndGuides(
  c: CanvasRenderingContext2D,
  guides: { id: string; axis: 'x' | 'y'; at: number }[],
  camera: { x: number; y: number; zoom: number },
  viewport: { width: number; height: number },
  box: ReturnType<typeof selectionBox>,
): void {
  const cam = cameraMatrix(camera);
  // Draw user page guides first (behind the ruler strips)
  c.save();
  c.strokeStyle = '#06B6D4';
  c.lineWidth = 1;
  for (const g of guides) {
    if (g.axis === 'x') {
      const sx = Math.round(applyTo(cam, { x: g.at, y: 0 }).x) + 0.5;
      if (sx >= RULER_SIZE && sx <= viewport.width) {
        c.beginPath();
        c.moveTo(sx, RULER_SIZE);
        c.lineTo(sx, viewport.height);
        c.stroke();
      }
    } else {
      const sy = Math.round(applyTo(cam, { x: 0, y: g.at }).y) + 0.5;
      if (sy >= RULER_SIZE && sy <= viewport.height) {
        c.beginPath();
        c.moveTo(RULER_SIZE, sy);
        c.lineTo(viewport.width, sy);
        c.stroke();
      }
    }
  }

  const dark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
  const bg = dark ? '#1D1D22' : '#FAF7F0';
  const border = dark ? 'rgba(255,255,255,0.12)' : 'rgba(22,22,26,0.14)';
  const ink = dark ? 'rgba(255,255,255,0.58)' : 'rgba(22,22,26,0.58)';

  // Top & left ruler backgrounds
  c.fillStyle = bg;
  c.fillRect(0, 0, viewport.width, RULER_SIZE);
  c.fillRect(0, 0, RULER_SIZE, viewport.height);

  // Highlight selected layer span on rulers
  if (box) {
    const pts = corners({ x: 0, y: 0, width: box.width, height: box.height }).map((p) => applyTo(multiply(cam, box.m), p));
    const minX = Math.max(RULER_SIZE, Math.min(...pts.map((p) => p.x)));
    const maxX = Math.min(viewport.width, Math.max(...pts.map((p) => p.x)));
    const minY = Math.max(RULER_SIZE, Math.min(...pts.map((p) => p.y)));
    const maxY = Math.min(viewport.height, Math.max(...pts.map((p) => p.y)));
    c.fillStyle = 'rgba(38, 83, 245, 0.16)';
    if (maxX > minX) c.fillRect(minX, 0, maxX - minX, RULER_SIZE);
    if (maxY > minY) c.fillRect(0, minY, RULER_SIZE, maxY - minY);
  }

  // Adaptive step so major ticks stay ~70–130px apart
  const steps = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
  const step = steps.find((s) => s * camera.zoom >= 68) ?? 5000;
  const sub = step / 5;

  c.strokeStyle = border;
  c.fillStyle = ink;
  c.font = '500 9px "Plus Jakarta Sans", system-ui, sans-serif';
  c.textBaseline = 'top';
  c.textAlign = 'left';

  // Horizontal ruler ticks
  const startX = Math.floor(camera.x / sub) * sub;
  const endX = camera.x + viewport.width / camera.zoom;
  for (let x = startX; x <= endX; x += sub) {
    const sx = Math.round((x - camera.x) * camera.zoom) + 0.5;
    if (sx < RULER_SIZE) continue;
    const major = Math.abs(Math.round(x / step) * step - x) < 1e-4;
    c.beginPath();
    c.moveTo(sx, major ? 4 : 13);
    c.lineTo(sx, RULER_SIZE);
    c.stroke();
    if (major) c.fillText(String(Math.round(x)), sx + 3, 2);
  }

  // Vertical ruler ticks
  const startY = Math.floor(camera.y / sub) * sub;
  const endY = camera.y + viewport.height / camera.zoom;
  for (let y = startY; y <= endY; y += sub) {
    const sy = Math.round((y - camera.y) * camera.zoom) + 0.5;
    if (sy < RULER_SIZE) continue;
    const major = Math.abs(Math.round(y / step) * step - y) < 1e-4;
    c.beginPath();
    c.moveTo(major ? 4 : 13, sy);
    c.lineTo(RULER_SIZE, sy);
    c.stroke();
    if (major) {
      c.save();
      c.translate(2, sy + 3);
      c.rotate(Math.PI / 2);
      c.fillText(String(Math.round(y)), 0, -9);
      c.restore();
    }
  }

  // Corner square & ruler borders
  c.fillStyle = bg;
  c.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
  c.strokeStyle = border;
  c.beginPath();
  c.moveTo(0, RULER_SIZE - 0.5);
  c.lineTo(viewport.width, RULER_SIZE - 0.5);
  c.moveTo(RULER_SIZE - 0.5, 0);
  c.lineTo(RULER_SIZE - 0.5, viewport.height);
  c.stroke();
  c.restore();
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
  for (const h of pen.handles) {
    const [a, b] = [at(h.from), at(h.to)];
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
  // Where three or more lines meet isn't a loose end, although every run of lines stops there.
  const spots = new Map<string, number>();
  const spot = (p: Point) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
  for (const path of pen.paths) if (!path.closed) for (const p of [path.points[0], path.points[path.points.length - 1]]) spots.set(spot(p), (spots.get(spot(p)) ?? 0) + 1);
  pen.paths.forEach((path, pi) => path.points.forEach((p, i) => {
    const on = (pen.selected?.path === pi && pen.selected.index === i) || hasPoint(pen.points, { path: pi, index: i });
    const a = at(p);
    const size = pen.closing && i === 0 ? 6 : 4;
    // Loose ends get a ring, so a line that was cut looks cut even while its ends still touch.
    if (!pen.next && !path.closed && (i === 0 || i === path.points.length - 1) && (spots.get(spot(p)) ?? 0) < 3) {
      c.save();
      c.strokeStyle = GUIDE;
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(a.x, a.y, i === 0 ? 10 : 7.5, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }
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
