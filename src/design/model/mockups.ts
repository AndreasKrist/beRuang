import { createNode, newId, solid, type Edit } from './document.ts';
import { drawPath } from './drawPath.ts';
import type { DesignNode, Paint, Point, Warp } from './types.ts';

/*
 * Our own drawings of screens and paper with a design in them. They are built around the shape of the
 * design, so nothing of it is cut off. The design is shown by a pattern fill that follows its frame, so a
 * mockup changes along with it.
 */

export type MockupKind = 'phone' | 'tablet' | 'laptop' | 'monitor' | 'browser' | 'poster' | 'card';
export const MOCKUPS: { id: MockupKind; en: string; idn: string }[] = [
  { id: 'phone', en: 'Phone', idn: 'Ponsel' }, { id: 'tablet', en: 'Tablet', idn: 'Tablet' }, { id: 'laptop', en: 'Laptop', idn: 'Laptop' }, { id: 'monitor', en: 'Monitor', idn: 'Monitor' },
  { id: 'browser', en: 'Browser window', idn: 'Jendela browser' }, { id: 'poster', en: 'Framed poster', idn: 'Poster berbingkai' }, { id: 'card', en: 'Paper stack', idn: 'Tumpukan kertas' },
];

export type MockupView = 'front' | 'left' | 'right' | 'above';
/** Corners as parts of the drawing: top left, top right, bottom left, bottom right. */
const VIEWS: Record<Exclude<MockupView, 'front'>, Point[]> = {
  left: [{ x: 0.06, y: 0 }, { x: 0.9, y: 0.1 }, { x: 0.06, y: 1 }, { x: 0.9, y: 0.9 }],
  right: [{ x: 0.1, y: 0.1 }, { x: 0.94, y: 0 }, { x: 0.1, y: 0.9 }, { x: 0.94, y: 1 }],
  above: [{ x: 0.34, y: 0.06 }, { x: 0.98, y: 0.26 }, { x: 0.02, y: 0.72 }, { x: 0.7, y: 0.98 }],
};
export const mockupWarp = (view: MockupView): Warp | undefined => (view === 'front' ? undefined : { cols: 2, rows: 2, points: VIEWS[view].map((p) => ({ ...p })) });

export interface MockupPart { d?: string; screen?: boolean; x?: number; y?: number; width?: number; height?: number; radius?: number; fill?: string; to?: string; stroke?: string; strokeWidth?: number }

const f = (n: number): number => Math.round(n * 100) / 100;
const box = (x: number, y: number, w: number, h: number, r = 0): string => {
  const k = Math.min(r, w / 2, h / 2);
  return k > 0 ? `M${f(x + k)} ${f(y)}h${f(w - 2 * k)}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(k)}v${f(h - 2 * k)}a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(k)}h${f(2 * k - w)}a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(-k)}v${f(2 * k - h)}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(-k)}Z` : `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;
};
const dot = (x: number, y: number, r: number): string => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(r * 2)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-r * 2)} 0Z`;

/** The parts of a mockup around a screen of this size, with the screen's corner at 0,0. */
export function mockupParts(kind: MockupKind, w: number, h: number): MockupPart[] {
  const s = Math.min(w, h);
  if (kind === 'phone' || kind === 'tablet') {
    const b = s * (kind === 'phone' ? 0.045 : 0.05);
    const r = s * (kind === 'phone' ? 0.13 : 0.06);
    const e = s * 0.012;
    return [
      ...(kind === 'phone' ? [{ d: box(-b - e * 1.6, h * 0.2, e * 3, h * 0.06, e) + box(-b - e * 1.6, h * 0.29, e * 3, h * 0.1, e) + box(w + b - e * 1.4, h * 0.25, e * 3, h * 0.13, e), fill: '#8B8D94' }] : []),
      { d: box(-b - e, -b - e, w + (b + e) * 2, h + (b + e) * 2, r + b + e), fill: '#C9CBD2', to: '#83858C' },
      { d: box(-b, -b, w + b * 2, h + b * 2, r + b), fill: '#0E0E11' },
      { screen: true, x: 0, y: 0, width: w, height: h, radius: r },
      ...(kind === 'phone' && h > w ? [{ d: box(w / 2 - s * 0.14, s * 0.03, s * 0.28, s * 0.075, s * 0.04), fill: '#0E0E11' }] : [{ d: dot(w / 2, -b / 2, e), fill: '#33343A' }]),
    ];
  }
  if (kind === 'laptop') {
    const b = s * 0.035;
    const lip = s * 0.045;
    const over = w * 0.13;
    const top = h + b * 1.6;
    return [
      { d: box(-b, -b, w + b * 2, h + b * 2.6, s * 0.035), fill: '#17171B' },
      { screen: true, x: 0, y: 0, width: w, height: h, radius: s * 0.008 },
      { d: `M${f(-over)} ${f(top)}h${f(w + over * 2)}v${f(lip * 0.45)}c0 ${f(lip * 0.6)} ${f(-lip)} ${f(lip * 0.75)} ${f(-lip * 2)} ${f(lip * 0.75)}h${f(-(w + over * 2 - lip * 4))}c${f(-lip)} 0 ${f(-lip * 2)} ${f(-lip * 0.15)} ${f(-lip * 2)} ${f(-lip * 0.75)}Z`, fill: '#E3E4E8', to: '#9A9CA4' },
      { d: `M${f(w * 0.42)} ${f(top)}h${f(w * 0.16)}c0 ${f(lip * 0.3)} ${f(-lip * 0.2)} ${f(lip * 0.35)} ${f(-lip * 0.5)} ${f(lip * 0.35)}h${f(-(w * 0.16 - lip))}c${f(-lip * 0.3)} 0 ${f(-lip * 0.5)} ${f(-lip * 0.05)} ${f(-lip * 0.5)} ${f(-lip * 0.35)}Z`, fill: '#A9ABB3' },
    ];
  }
  if (kind === 'monitor') {
    const b = s * 0.03;
    const chin = s * 0.07;
    const foot = w * 0.3;
    const y = h + b + chin;
    return [
      { d: `M${f(w / 2 - w * 0.07)} ${f(y)}h${f(w * 0.14)}l${f(w * 0.015)} ${f(s * 0.17)}h${f(-w * 0.17)}Z`, fill: '#B4B6BE', to: '#D6D7DC' },
      { d: box(w / 2 - foot / 2, y + s * 0.165, foot, s * 0.022, s * 0.011), fill: '#C9CBD2', to: '#8F9199' },
      { d: box(-b, -b, w + b * 2, h + b * 2 + chin, s * 0.03), fill: '#D9DADF', to: '#B4B6BE' },
      { d: box(-b, -b, w + b * 2, h + b * 1.6, s * 0.03), fill: '#111115' },
      { screen: true, x: 0, y: 0, width: w, height: h, radius: 0 },
    ];
  }
  if (kind === 'browser') {
    const bar = Math.max(28, Math.min(64, w * 0.045));
    const r = bar * 0.32;
    return [
      { d: box(0, -bar, w, h + bar, r), fill: '#EDE8DD' },
      { d: ['#FF5626', '#FFC928', '#14B87A'].map((_, i) => dot(bar * (0.55 + i * 0.5), -bar / 2, bar * 0.14)).join(''), fill: '#B9B2A2' },
      { d: box(w * 0.28, -bar * 0.8, w * 0.44, bar * 0.6, bar * 0.3), fill: '#FAF7F0' },
      { screen: true, x: 0, y: 0, width: w, height: h, radius: 0 },
      { d: box(0, -bar, w, h + bar, r), stroke: '#16161A', strokeWidth: Math.max(1, bar * 0.04) },
    ];
  }
  if (kind === 'poster') {
    const b = s * 0.03;
    const mat = s * 0.07;
    return [
      { d: box(-mat - b, -mat - b, w + (mat + b) * 2, h + (mat + b) * 2), fill: '#3A2A1E', to: '#1F1610' },
      { d: box(-mat, -mat, w + mat * 2, h + mat * 2), fill: '#FBFAF6' },
      { d: box(-mat, -mat, w + mat * 2, mat * 0.12), fill: '#DAD5C8' },
      { screen: true, x: 0, y: 0, width: w, height: h, radius: 0 },
    ];
  }
  const step = s * 0.018;
  return [
    ...[3, 2, 1].map((i) => ({ d: box(step * i, step * i, w, h, s * 0.01), fill: ['', '#EFEBE1', '#E4DFD2', '#D8D2C3'][i] })),
    { screen: true, x: 0, y: 0, width: w, height: h, radius: s * 0.01 },
  ];
}

/** Real screens have a shape of their own. Windows, frames and paper take the shape of the design. */
const SHAPE: Partial<Record<MockupKind, number>> = { phone: 390 / 844, tablet: 834 / 1112, laptop: 1440 / 900, monitor: 1600 / 900 };
export type MockupFit = 'fit' | 'fill';

/** The screen a design of this size is shown on, at the design's own scale. Phones and tablets can lie on their side. */
export function mockupScreen(kind: MockupKind, w: number, h: number, fit: MockupFit): { width: number; height: number } {
  const own = SHAPE[kind];
  if (!own) return { width: w, height: h };
  const shape = w > h && own < 1 ? 1 / own : own;
  if (Math.abs(w / h / shape - 1) < 0.03) return { width: w, height: h };
  const width = Math.round(fit === 'fit' ? Math.max(w, h * shape) : Math.min(w, h * shape));
  return { width, height: Math.round(width / shape) };
}

/** Shows a frame on a device or on paper. The frame can keep changing; `x`, `y` is the corner of the screen. */
export function insertMockup(edit: Edit, frameId: string, kind: MockupKind, view: MockupView, parentId: string, x: number, y: number, name: string, fit: MockupFit = 'fit'): string {
  const frame = edit.nodes[frameId];
  const { width: w, height: h } = mockupScreen(kind, frame.width, frame.height, fit);
  // Paper and windows have the shape of the design, so there is nothing next to it.
  const whole = fit === 'fit' && !!SHAPE[kind];
  const own = frame.fills.find((p) => p.visible && p.type === 'solid');
  const group = edit.insert(createNode('group', { parentId, order: edit.topOrder(parentId), name, x, y, lockRatio: true })).id;
  const paint = (p: MockupPart): Paint[] => (!p.fill ? [] : [p.to
    ? { id: newId(), type: 'linear', angle: 180, opacity: 1, visible: true, stops: [{ offset: 0, color: p.fill }, { offset: 1, color: p.to }] }
    : solid(p.fill)]);
  for (const p of mockupParts(kind, w, h)) {
    if (p.screen) {
      const r = p.radius ?? 0;
      edit.insert(createNode('rectangle', {
        parentId: group, order: edit.topOrder(group), name: 'Screen', x: p.x, y: p.y, width: p.width, height: p.height, radius: [r, r, r, r],
        fills: [
          // Next to a design that is shown whole, its own background goes on.
          ...(whole ? [solid(own?.type === 'solid' ? own.color : '#16161A')] : []),
          { id: newId(), type: 'pattern', sourceFrameId: frameId, scale: 1, spacing: 0, offsetX: 0, offsetY: 0, ...(whole ? { contain: true } : { cover: true }), opacity: 1, visible: true },
        ],
      }));
    } else drawPath(edit, p.d!, group, 0, 0, 1, { name: 'Vector', fills: paint(p), strokes: p.stroke ? [solid(p.stroke)] : [], strokeWidth: p.strokeWidth ?? 0 });
  }
  const s = Math.min(w, h);
  const look: Partial<DesignNode> = { effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: '#16161A', opacity: 0.28, x: 0, y: Math.round(s * 0.04), blur: Math.round(s * 0.09) }], warp: mockupWarp(view) };
  edit.patch(group, look);
  return group;
}
