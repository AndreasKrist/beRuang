import { arc, area, curveLinear, curveMonotoneX, line, pie } from 'd3-shape';
import { setPaths } from './commands.ts';
import { readAmount } from './dataText.ts';
import { createNode, solid, type Edit } from './document.ts';
import type { ChartKind, ChartSpec, DesignNode } from './types.ts';
import { fromPathText } from './vector.ts';

/*
 * Charts. The frame keeps its data in `chart`; what is in it are plain vectors, rectangles and texts that
 * are drawn again whenever the data, the kind or the size changes. Loaded only when a chart is used.
 */

export const CHART_COLORS = ['#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96', '#8D45E8', '#0092B3', '#B5673F'];
export const CHART_KINDS: ChartKind[] = ['bar', 'line', 'area', 'pie', 'donut'];

/** First row: names of the series. First column: labels. */
export const chartNumbers = (data: string[][]): { labels: string[]; series: { name: string; values: number[] }[] } => {
  const [head = [], ...rows] = data;
  const columns = Math.max(2, ...data.map((r) => r.length));
  return { labels: rows.map((r) => r[0] ?? ''), series: Array.from({ length: columns - 1 }, (_, c) => ({ name: head[c + 1] ?? '', values: rows.map((r) => readAmount(r[c + 1] ?? '')) })) };
};

/** Rows a pie can't show: nothing, less than nothing, or no number. Empty rows don't count. */
export const skippedRows = (data: string[][]): number => {
  const { labels, series } = chartNumbers(data);
  return labels.filter((l, i) => (l.trim() || data[i + 1][1]?.trim()) && !((series[0]?.values[i] ?? 0) > 0)).length;
};

/** Round steps for an axis that covers these numbers and always 0. */
export function niceTicks(low: number, high: number, about = 5): number[] {
  const [a, b] = [Math.min(0, low), Math.max(0, high)];
  const span = b - a || 1;
  const raw = span / about;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((k) => k >= raw * 0.999)!;
  const first = Math.floor(a / step + 1e-9);
  const last = Math.ceil(b / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Math.round((first + i) * step * 1e6) / 1e6);
}

const short = (n: number): string => {
  const a = Math.abs(n);
  const cut = (v: number) => String(Math.round(v * 10) / 10);
  return a >= 1e9 ? `${cut(n / 1e9)}B` : a >= 1e6 ? `${cut(n / 1e6)}M` : a >= 1e4 ? `${cut(n / 1e3)}k` : String(Math.round(n * 100) / 100);
};

/** Draws the chart into its frame from scratch, at the frame's size. */
export function drawChart(edit: Edit, id: string, spec: ChartSpec): void {
  for (const k of edit.children(id)) edit.remove(k.id);
  edit.patch(id, { chart: spec });
  const { width: W, height: H } = edit.nodes[id];
  const { labels, series } = chartNumbers(spec.data);
  const color = (i: number) => spec.colors[i % spec.colors.length] ?? CHART_COLORS[i % CHART_COLORS.length];
  const size = Math.max(9, Math.min(28, Math.min(W, H) * 0.036));
  const scale = { h: 'scale', v: 'scale' } as const;
  const add = (type: DesignNode['type'], props: Partial<DesignNode>) => edit.insert(createNode(type, { parentId: id, order: edit.topOrder(id), constraints: scale, ...props })).id;
  const shape = (d: string, name: string, look: Partial<DesignNode>) => {
    const paths = fromPathText(d);
    if (paths.length) setPaths(edit, add('vector', { name, x: 0, y: 0, width: 1, height: 1, fills: [], strokes: [], ...look }), paths);
  };
  // Names say what a layer belongs to, so the list of layers can be read.
  const named = (of: string, what: 'label' | 'key' | 'value' | 'point') => (of.trim() ? `${of.trim().slice(0, 40)} ${what}` : what[0].toUpperCase() + what.slice(1));
  const text = (name: string, words: string, x: number, y: number, w: number, align: 'left' | 'center' | 'right', look: { fill?: string; weight?: number; size?: number } = {}) => {
    const s = look.size ?? size;
    const node = createNode('text', { parentId: id, order: 'V' });
    return add('text', { name, x, y: y - s * 0.65, width: w, height: s * 1.3, text: words, textResize: 'fixed', fills: [solid(look.fill ?? spec.ink)], textStyle: { ...node.textStyle!, fontFamily: spec.font, fontSize: Math.round(s * 10) / 10, fontWeight: look.weight ?? 500, lineHeight: 1.3, align, verticalAlign: 'middle' } });
  };
  const round = spec.kind === 'pie' || spec.kind === 'donut';
  const names = round ? labels : series.map((s) => s.name);
  // A slice that isn't there needs no key. The others keep the color of their row.
  const keys = names.map((name, i) => ({ name, i })).filter(({ i }) => !round || (series[0]?.values[i] ?? 0) > 0);
  const legend = spec.legend && keys.some((k) => k.name);
  const pad = size * 1.2;
  let bottom = H - pad;
  if (legend) {
    const each = Math.min((W - pad * 2) / keys.length, Math.max(...keys.map((k) => k.name.length), 3) * size * 0.62 + size * 2.4);
    const from = (W - each * keys.length) / 2;
    keys.forEach(({ name: n, i }, at) => {
      add('ellipse', { name: named(n, 'key'), x: from + each * at, y: bottom - size * 0.95, width: size * 0.8, height: size * 0.8, fills: [solid(color(i))] });
      text(named(n, 'label'), n, from + each * at + size * 1.15, bottom - size * 0.55, Math.max(1, each - size * 1.5), 'left');
    });
    bottom -= size * 2.2;
  }

  if (round) {
    const values = labels.map((_, i) => Math.max(0, series[0]?.values[i] ?? 0));
    const total = values.reduce((s, v) => s + v, 0) || 1;
    const r = Math.max(8, Math.min(W - pad * 2, bottom - pad) / 2);
    const [cx, cy] = [W / 2, pad + (bottom - pad) / 2];
    const make = arc<{ startAngle: number; endAngle: number }>().innerRadius(spec.kind === 'donut' ? r * 0.58 : 0).outerRadius(r).digits(3);
    pie<number>().sort(null)(values).forEach((slice, i) => {
      if (!values[i]) return;
      const at = { startAngle: slice.startAngle, endAngle: slice.endAngle };
      const d = make(at)!;
      const before = edit.children(id).length;
      shape(d, labels[i] || 'Slice', { fills: [solid(color(i))], strokes: [solid(spec.paper)], strokeWidth: Math.max(1, r * 0.012), strokeAlign: 'center', strokeJoin: 'round' });
      const made = edit.children(id)[before];
      if (made) edit.patch(made.id, { x: made.x + cx, y: made.y + cy });
      if (spec.values && values[i] / total > 0.045) {
        const middle = arc<{ startAngle: number; endAngle: number }>().innerRadius(spec.kind === 'donut' ? r * 0.58 : r * 0.32).outerRadius(r).centroid(at);
        const light = parseInt(color(i).slice(1, 3), 16) * 0.3 + parseInt(color(i).slice(3, 5), 16) * 0.59 + parseInt(color(i).slice(5, 7), 16) * 0.11 > 150;
        text(named(labels[i], 'value'), `${Math.round((values[i] / total) * 100)}%`, cx + middle[0] - size * 2.5, cy + middle[1], size * 5, 'center', { fill: light ? '#16161A' : '#FFFFFF', weight: 700 });
      }
    });
    if (spec.kind === 'donut' && spec.values) text('Total', short(total), cx - r * 0.5, cy, r, 'center', { weight: 800, size: r * 0.26 });
    return;
  }

  const all = series.flatMap((s) => s.values);
  const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all), H < 260 ? 3 : 5);
  const [low, high] = [ticks[0], ticks[ticks.length - 1]];
  const side = spec.grid ? Math.max(...ticks.map((t) => short(t).length)) * size * 0.66 + size * 0.6 : 0;
  const plot = { x: pad + side, y: pad + (spec.values ? size : size * 0.4), w: 0, h: 0 };
  plot.w = Math.max(10, W - pad - plot.x);
  plot.h = Math.max(10, bottom - size * 1.7 - plot.y);
  const y = (v: number) => plot.y + plot.h - ((v - low) / (high - low || 1)) * plot.h;
  if (spec.grid) for (const t of ticks) {
    add('line', { name: `Grid ${short(t)}`, x: plot.x, y: y(t), width: plot.w, height: 0, strokes: [{ ...solid(spec.ink), opacity: t === 0 ? 0.5 : 0.14 }], strokeWidth: Math.max(1, size * 0.07) });
    text(named(short(t), 'label'), short(t), 0, y(t), plot.x - size * 0.6, 'right');
  }
  const band = plot.w / Math.max(1, labels.length);
  const points = spec.kind !== 'bar';
  const mid = (i: number) => (points && labels.length > 1 ? plot.x + band / 2 + ((plot.w - band) * i) / (labels.length - 1) : plot.x + band * (i + 0.5));
  labels.forEach((l, i) => text(named(l, 'label'), l, mid(i) - band / 2, bottom - size * 0.6, band, 'center'));

  // With one series the month says enough; with more, which one it is comes first.
  const spotName = (s: string, i: number) => [series.length > 1 || !labels[i] ? s : '', labels[i]].filter(Boolean).join(' ');
  if (spec.kind === 'bar') {
    const room = band * 0.7;
    const each = room / Math.max(1, series.length);
    series.forEach((s, k) => s.values.forEach((v, i) => {
      const x = mid(i) - room / 2 + each * k;
      const top = Math.min(y(v), y(0));
      const h = Math.max(1, Math.abs(y(v) - y(0)));
      const r = Math.min(each * 0.18, h / 2, 12);
      add('rectangle', { name: spotName(s.name, i) || 'Bar', x: x + each * 0.06, y: top, width: Math.max(1, each * 0.88), height: h, radius: v >= 0 ? [r, r, 0, 0] : [0, 0, r, r], fills: [solid(series.length === 1 && spec.varied ? color(i) : color(k))] });
      if (spec.values) text(named(spotName(s.name, i), 'value'), short(v), x - each * 0.5, v >= 0 ? top - size * 0.75 : top + h + size * 0.75, each * 2, 'center', { weight: 700 });
    }));
    return;
  }
  const curve = spec.smooth ? curveMonotoneX : curveLinear;
  series.forEach((s, k) => {
    const at = s.values.map((v, i): [number, number] => [mid(i), y(v)]);
    const stroke = { strokes: [solid(color(k))], strokeWidth: Math.max(1.5, size * 0.2), strokeAlign: 'center' as const, strokeCap: 'round' as const, strokeJoin: 'round' as const };
    if (spec.kind === 'area') shape(area<[number, number]>().x((p) => p[0]).y1((p) => p[1]).y0(y(0)).curve(curve).digits(3)(at) ?? '', s.name || 'Area', { fills: [{ ...solid(color(k)), opacity: 0.22 }] });
    shape(line<[number, number]>().curve(curve).digits(3)(at) ?? '', s.name || 'Line', stroke);
    const d = size * 0.62;
    at.forEach(([px, py], i) => {
      add('ellipse', { name: named(spotName(s.name, i), 'point'), x: px - d / 2, y: py - d / 2, width: d, height: d, fills: [solid(spec.paper)], strokes: [solid(color(k))], strokeWidth: Math.max(1.5, size * 0.18) });
      if (spec.values) text(named(spotName(s.name, i), 'value'), short(s.values[i]), px - size * 2.5, py - size * 1.05, size * 5, 'center', { weight: 700 });
    });
  });
}

export const newChart = (kind: ChartKind, data: string[][]): ChartSpec => ({
  kind, data, colors: CHART_COLORS, legend: true, grid: true, values: kind === 'pie' || kind === 'donut', smooth: false, ink: '#16161A', paper: '#FFFFFF', font: 'DM Sans',
});

export function insertChart(edit: Edit, spec: ChartSpec, parentId: string, x: number, y: number, width: number, height: number, name: string): string {
  const id = edit.insert(createNode('frame', { parentId, order: edit.topOrder(parentId), name, x, y, width, height, radius: [14, 14, 14, 14], fills: [solid(spec.paper)], clip: false })).id;
  drawChart(edit, id, spec);
  return id;
}
