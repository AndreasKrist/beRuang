import { createNode, newId, solid, type Edit } from './document.ts';
import type { DesignNode } from './types.ts';
import { fromPathText, shapeFrom } from './vector.ts';

/*
 * Our own drawings: arrows, blobs, badges, dividers, bubbles, photo frames and stickers. All of them are
 * plain path data on a 100-unit grid, so what lands in a design is an ordinary, editable vector.
 */

export type ElementGroup = 'arrows' | 'blobs' | 'badges' | 'dividers' | 'bubbles' | 'frames' | 'stickers';
interface Part { d: string; fill?: string; stroke?: string; width?: number; evenOdd?: boolean; photo?: boolean; round?: boolean }
export interface ElementShape { id: string; group: ElementGroup; en: string; idn: string; parts: Part[]; find?: string }

const f = (n: number): number => Math.round(n * 100) / 100;
const ring = (n: number, at: (i: number) => [number, number]): string => Array.from({ length: n }, (_, i) => at(i)).map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)} ${f(y)}`).join('') + 'Z';
const polar = (r: number, a: number, cx = 50, cy = 50): [number, number] => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
/** A closed line of points, rounded off into one soft outline. */
function soft(points: [number, number][]): string {
  const mid = (a: [number, number], b: [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = points.length;
  const [sx, sy] = mid(points[n - 1], points[0]);
  return `M${f(sx)} ${f(sy)}` + points.map((p, i) => { const [x, y] = mid(p, points[(i + 1) % n]); return `Q${f(p[0])} ${f(p[1])} ${f(x)} ${f(y)}`; }).join('') + 'Z';
}
const blob = (radii: number[], wide = 1): string => soft(radii.map((r, i) => polar(r, (i / radii.length) * Math.PI * 2 - Math.PI / 2)).map(([x, y]) => [50 + (x - 50) * wide, y]));
const burst = (points: number, inner: number): string => ring(points * 2, (i) => polar(i % 2 ? inner : 50, (i / points) * Math.PI - Math.PI / 2));
const scallop = (n: number, r = 44): string => {
  const step = (Math.PI * 2) / n;
  const reach = r * Math.sin(step / 2);
  return Array.from({ length: n }, (_, i) => { const [x, y] = polar(r, i * step); const [x2, y2] = polar(r, (i + 1) * step); return `${i ? '' : `M${f(x)} ${f(y)}`}A${f(reach)} ${f(reach)} 0 0 1 ${f(x2)} ${f(y2)}`; }).join('') + 'Z';
};
const circle = (cx: number, cy: number, r: number): string => `M${f(cx - r)} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`;
const box = (x: number, y: number, w: number, h: number, r = 0): string => (r ? `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z` : `M${x} ${y}h${w}v${h}h${-w}Z`);
const wave = (n: number, high: number): string => 'M0 10' + Array.from({ length: n }, (_, i) => `Q${f((200 / n) * (i + 0.5))} ${i % 2 ? 10 + high : 10 - high} ${f((200 / n) * (i + 1))} 10`).join('');

const INK = '#16161A', BLUE = '#2653F5', RED = '#FF5626', SUN = '#FFC928', MINT = '#14B87A', PINK = '#EC3D96', PAPER = '#FAF7F0', TINT = '#E4DDCF';
const shape = (id: string, group: ElementGroup, en: string, idn: string, parts: Part[] | string, fill = INK, find?: string): ElementShape =>
  ({ id, group, en, idn, parts: typeof parts === 'string' ? [{ d: parts, fill }] : parts, find });
const line = (d: string, width = 6, stroke = INK): Part => ({ d, stroke, width, round: true });

export const ELEMENTS: ElementShape[] = [
  shape('arrow-block', 'arrows', 'Block arrow', 'Panah balok', 'M0 35h55V12l45 38-45 38V65H0Z', BLUE),
  shape('arrow-chevron', 'arrows', 'Chevron', 'Panah siku', 'M20 0h28l36 50-36 50H20l36-50Z', RED),
  shape('arrow-curve', 'arrows', 'Curved arrow', 'Panah lengkung', [line('M8 82C14 34 48 12 88 22'), line('M66 6l24 16-18 24')]),
  shape('arrow-loop', 'arrows', 'Loop arrow', 'Panah putar', [line('M4 70c22-2 44-14 46-34C52 18 30 16 32 34c2 24 34 30 62 20'), line('M78 38l18 15-14 19')]),
  shape('arrow-hand', 'arrows', 'Hand-drawn arrow', 'Panah coretan', [line('M6 56c20-8 28 6 44-2 12-6 22-4 42-6', 5), line('M74 30c4 8 12 14 20 18-8 4-14 12-18 22', 5)]),
  shape('arrow-double', 'arrows', 'Double arrow', 'Panah dua arah', 'M0 50l26-26v16h48V24l26 26-26 26V60H26v16Z', MINT),
  shape('arrow-circle', 'arrows', 'Arrow in a circle', 'Panah dalam lingkaran', [{ d: circle(50, 50, 50), fill: SUN }, line('M28 50h42M52 30l20 20-20 20', 7)]),
  shape('arrow-down-long', 'arrows', 'Scroll down', 'Gulir ke bawah', [line('M50 4v88M28 70l22 22 22-22')], INK, 'scroll swipe'),

  ...[[48, 42, 50, 38, 47, 44], [50, 36, 46, 50, 40, 48, 38], [44, 50, 34, 48, 46, 36, 50, 42], [50, 40, 50, 40, 50, 40], [38, 50, 44, 34, 50, 46, 40]].map((r, i) =>
    shape(`blob-${i + 1}`, 'blobs', `Blob ${i + 1}`, `Gumpalan ${i + 1}`, blob(r), [PINK, BLUE, SUN, MINT, RED][i], 'organic shape bentuk')),
  shape('blob-pebble', 'blobs', 'Pebble', 'Kerikil', blob([36, 48, 40, 34, 46, 42], 1.02), TINT),
  shape('blob-half', 'blobs', 'Half circle', 'Setengah lingkaran', 'M0 75a50 50 0 0 1 100 0Z', RED),
  shape('blob-quarter', 'blobs', 'Quarter circle', 'Seperempat lingkaran', 'M0 0a100 100 0 0 1 100 100H0Z', BLUE),
  shape('blob-arch', 'blobs', 'Arch', 'Lengkung', 'M10 100V48a40 40 0 0 1 80 0v52Z', SUN, 'door pintu'),
  shape('blob-pill', 'blobs', 'Pill', 'Kapsul', box(0, 28, 100, 44, 22), MINT),
  shape('blob-petals', 'blobs', 'Four petals', 'Empat kelopak', 'M50 50C50 20 65 0 100 0c0 35-20 50-50 50 30 0 50 15 50 50-35 0-50-20-50-50 0 30-15 50-50 50 0-35 20-50 50-50C20 50 0 35 0 0c35 0 50 20 50 50Z', PINK, 'flower bunga'),

  shape('badge-burst', 'badges', 'Burst', 'Ledakan', burst(16, 40), RED, 'sale promo diskon star'),
  shape('badge-spiky', 'badges', 'Spiky burst', 'Ledakan runcing', burst(24, 42), SUN, 'sale promo diskon'),
  shape('badge-scallop', 'badges', 'Scalloped circle', 'Lingkaran bergelombang', scallop(14), BLUE, 'seal stempel'),
  shape('badge-seal', 'badges', 'Seal', 'Segel', [{ d: scallop(20, 45), fill: INK }, { d: circle(50, 50, 36), stroke: PAPER, width: 1.5 }], INK, 'stempel award'),
  shape('badge-ribbon', 'badges', 'Ribbon', 'Pita', [{ d: 'M0 38h24v40H0l10-20ZM100 38H76v40h24L90 58Z', fill: '#C23A12' }, { d: box(14, 26, 72, 40), fill: RED }], RED, 'banner'),
  shape('badge-tag', 'badges', 'Price tag', 'Label harga', [{ d: `M36 18h56a8 8 0 0 1 8 8v48a8 8 0 0 1-8 8H36L4 50Z${circle(34, 50, 6)}`, fill: MINT, evenOdd: true }], MINT, 'sale promo diskon'),
  shape('badge-shield', 'badges', 'Shield', 'Perisai', 'M50 0c16 10 30 13 44 13v35c0 28-20 44-44 52C26 92 6 76 6 48V13C20 13 34 10 50 0Z', BLUE),
  shape('badge-ticket', 'badges', 'Ticket', 'Tiket', 'M0 25h100v16a9 9 0 0 0 0 18v16H0V59a9 9 0 0 0 0-18Z', SUN, 'coupon kupon voucher'),
  shape('badge-medal', 'badges', 'Medal', 'Medali', [{ d: 'M30 58l-10 42 18-9 12 9 0-34ZM70 58l10 42-18-9-12 9 0-34Z', fill: RED }, { d: scallop(12, 33).replace(/M/, 'M'), fill: SUN }, { d: circle(50, 50, 20), stroke: INK, width: 2 }], SUN, 'award juara'),

  shape('divider-wave', 'dividers', 'Wavy line', 'Garis ombak', [{ d: wave(10, 9), stroke: BLUE, width: 4, round: true }]),
  shape('divider-zigzag', 'dividers', 'Zigzag', 'Zigzag', [{ d: 'M0 16' + Array.from({ length: 12 }, (_, i) => `L${f((200 / 12) * (i + 1))} ${i % 2 ? 16 : 4}`).join(''), stroke: RED, width: 4, round: true }]),
  shape('divider-dots', 'dividers', 'Dots', 'Titik-titik', Array.from({ length: 13 }, (_, i) => circle(4 + i * 16, 10, 3.2)).join(''), INK),
  shape('divider-diamond', 'dividers', 'Line with a diamond', 'Garis dengan wajik', [{ d: 'M0 10h86M114 10h86', stroke: INK, width: 1.5 }, { d: 'M100 1l9 9-9 9-9-9Z', fill: INK }], INK, 'ornament elegant'),
  shape('divider-leaf', 'dividers', 'Line with leaves', 'Garis dengan daun', [{ d: 'M0 10h74M126 10h74', stroke: MINT, width: 1.5 }, { d: 'M100 10c-6-10-18-10-24 0 6 10 18 10 24 0ZM100 10c6-10 18-10 24 0-6 10-18 10-24 0Z', fill: MINT }], MINT, 'ornament wedding'),
  shape('divider-brush', 'dividers', 'Brush stroke', 'Sapuan kuas', 'M2 11C30 5 70 4 110 5c34 1 66 0 88 3-18 1-34 3-50 4 14 0 26 1 34 3-46-1-96 1-140 2 8-2 14-3 22-4C40 13 20 13 2 11Z', SUN, 'underline highlight garis bawah'),

  shape('bubble-round', 'bubbles', 'Round speech bubble', 'Balon bicara bulat', 'M50 8c28 0 48 16 48 36S78 80 50 80c-6 0-11-1-16-2L12 94l5-23C7 64 2 55 2 44 2 24 22 8 50 8Z', BLUE),
  shape('bubble-box', 'bubbles', 'Speech bubble', 'Balon bicara', 'M12 10h76a12 12 0 0 1 12 12v40a12 12 0 0 1-12 12H46L26 94V74H12A12 12 0 0 1 0 62V22A12 12 0 0 1 12 10Z', PINK),
  shape('bubble-think', 'bubbles', 'Thought bubble', 'Balon pikiran', [{ d: 'M28 70a20 20 0 0 1-8-38 22 22 0 0 1 38-14 20 20 0 0 1 32 14 20 20 0 0 1-6 38Z', fill: SUN }, { d: circle(26, 82, 7) + circle(12, 94, 4), fill: SUN }], SUN),
  shape('bubble-shout', 'bubbles', 'Shout', 'Teriakan', 'M50 0l10 20 20-14-3 24 23 2-17 17 17 15-24 3 4 24-20-12-9 21-12-20-20 13 4-24-23-1 17-17L0 34l24-3-4-23 20 12Z', RED, 'comic boom komik'),
  shape('bubble-quote', 'bubbles', 'Quote marks', 'Tanda kutip', 'M4 58c0-24 12-40 34-44l4 9C30 27 25 34 25 42h17v36H4ZM56 58c0-24 12-40 34-44l4 9C82 27 77 34 77 42h17v36H56Z', INK, 'testimonial kutipan'),
  shape('bubble-chat', 'bubbles', 'Two messages', 'Dua pesan', [{ d: box(0, 10, 66, 34, 12) + 'M8 40v14l14-12Z', fill: TINT }, { d: box(34, 54, 66, 34, 12) + 'M92 84v14L78 86Z', fill: BLUE }], BLUE, 'conversation percakapan'),

  shape('frame-polaroid', 'frames', 'Polaroid', 'Polaroid', [{ d: box(4, 0, 92, 100), fill: '#FFFFFF' }, { d: box(11, 7, 78, 72), fill: TINT, photo: true }], '#FFFFFF', 'photo foto'),
  shape('frame-arch', 'frames', 'Arch photo', 'Foto lengkung', [{ d: 'M12 100V50a38 38 0 0 1 76 0v50Z', fill: TINT, photo: true }], TINT, 'photo foto'),
  shape('frame-circle', 'frames', 'Round photo with ring', 'Foto bulat bercincin', [{ d: circle(50, 50, 42), fill: TINT, photo: true }, { d: circle(50, 50, 48), stroke: RED, width: 2.5 }], TINT, 'photo foto avatar'),
  shape('frame-blob', 'frames', 'Blob photo', 'Foto gumpalan', [{ d: blob([48, 42, 50, 38, 47, 44]), fill: TINT, photo: true }], TINT, 'photo foto'),
  shape('frame-film', 'frames', 'Film strip', 'Rol film', [{ d: box(0, 14, 100, 72) + Array.from({ length: 9 }, (_, i) => box(4 + i * 10.8, 18, 6, 6, 1) + box(4 + i * 10.8, 76, 6, 6, 1)).join(''), fill: INK, evenOdd: true }, { d: box(4, 28, 28, 44), fill: TINT, photo: true }, { d: box(36, 28, 28, 44), fill: TINT, photo: true }, { d: box(68, 28, 28, 44), fill: TINT, photo: true }], INK, 'photo foto'),
  shape('frame-star', 'frames', 'Star photo', 'Foto bintang', [{ d: burst(5, 23), fill: TINT, photo: true }], TINT, 'photo foto'),
  shape('frame-tape', 'frames', 'Taped photo', 'Foto berselotip', [{ d: box(6, 10, 88, 80), fill: TINT, photo: true }, { d: 'M34 2l34 4-1 11-34-4Z', fill: '#F3DFA2' }], TINT, 'photo foto scrapbook'),

  shape('sticker-heart', 'stickers', 'Heart', 'Hati', 'M50 92C18 70 2 52 2 32 2 16 14 6 27 6c10 0 18 5 23 14C55 11 63 6 73 6c13 0 25 10 25 26 0 20-16 38-48 60Z', PINK, 'love cinta'),
  shape('sticker-sun', 'stickers', 'Sun', 'Matahari', [{ d: burst(12, 36), fill: SUN }, { d: circle(50, 50, 28), fill: RED }], SUN, 'summer cerah'),
  shape('sticker-cloud', 'stickers', 'Cloud', 'Awan', 'M26 80a22 22 0 0 1-3-44 28 28 0 0 1 53-4 24 24 0 0 1 0 48Z', '#BFD0FF', 'sky langit'),
  shape('sticker-flower', 'stickers', 'Flower', 'Bunga', [{ d: Array.from({ length: 6 }, (_, i) => { const [x, y] = polar(28, (i / 6) * Math.PI * 2); return circle(f(x), f(y), 20); }).join(''), fill: '#FFFFFF' }, { d: circle(50, 50, 15), fill: SUN }], '#FFFFFF', 'daisy'),
  shape('sticker-bolt', 'stickers', 'Lightning', 'Kilat', 'M60 0L14 58h30l-8 42 50-62H54Z', SUN, 'flash energy'),
  shape('sticker-crown', 'stickers', 'Crown', 'Mahkota', 'M8 80L0 26l26 20L50 12l24 34 26-20-8 54Z', SUN, 'king queen raja'),
  shape('sticker-smile', 'stickers', 'Smiley', 'Senyum', [{ d: circle(50, 50, 48), fill: SUN }, { d: circle(34, 40, 5) + circle(66, 40, 5), fill: INK }, line('M28 60c10 16 34 16 44 0', 5)], SUN, 'happy senang'),
  shape('sticker-sparkle', 'stickers', 'Sparkles', 'Kilauan', 'M42 8c4 28 12 36 40 40-28 4-36 12-40 40-4-28-12-36-40-40 28-4 36-12 40-40ZM84 2c2 11 5 14 16 16-11 2-14 5-16 16-2-11-5-14-16-16 11-2 14-5 16-16Z', SUN, 'magic star bintang'),
  shape('sticker-leaf', 'stickers', 'Leaf', 'Daun', [{ d: 'M96 4C40 4 6 30 8 76c0 6 2 12 4 18C60 96 98 62 96 4Z', fill: MINT }, { d: 'M12 94C30 62 52 40 76 26', stroke: '#0B7A50', width: 3, round: true }], MINT, 'nature alam'),
  shape('sticker-mug', 'stickers', 'Mug', 'Cangkir', [{ d: 'M74 40h10a16 16 0 0 1 0 32H72v-8h12a8 8 0 0 0 0-16H74Z', fill: RED }, { d: 'M10 32h66v40a22 22 0 0 1-22 22H32a22 22 0 0 1-22-22Z', fill: RED }, line('M30 6c-6 8 6 10 0 18M50 6c-6 8 6 10 0 18', 4)], RED, 'coffee kopi tea teh'),
];

export const ELEMENT_GROUPS: ElementGroup[] = ['frames', 'arrows', 'badges', 'blobs', 'bubbles', 'dividers', 'stickers'];

export const findElements = (query: string): ElementShape[] => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return ELEMENTS.filter((e) => { const all = `${e.en} ${e.idn} ${e.group} ${e.find ?? ''}`.toLowerCase(); return words.every((w) => all.includes(w)); });
};

/** A drawing from path data, at its own size times `scale`, with its corner at x, y of the drawing's grid. */
export function drawPath(edit: Edit, d: string, parentId: string, x: number, y: number, scale: number, look: Partial<DesignNode>, evenOdd = false): string {
  const { shape: vector, box: b } = shapeFrom(fromPathText(d), evenOdd);
  return edit.insert(createNode('vector', {
    parentId, order: edit.topOrder(parentId), x: x + b.x * scale, y: y + b.y * scale, width: b.width * scale, height: b.height * scale,
    vector, strokeAlign: 'center', ...look,
  })).id;
}

/** Puts one of our drawings into a design. `size` is how wide its 100-unit grid becomes. */
export function insertElement(edit: Edit, element: ElementShape, parentId: string, x: number, y: number, size: number, name = element.en): string {
  const scale = size / (element.group === 'dividers' ? 200 : 100);
  const single = element.parts.length === 1;
  const home = single ? parentId : edit.insert(createNode('group', { parentId, order: edit.topOrder(parentId), name, x, y, lockRatio: true })).id;
  let last = '';
  for (const p of element.parts) {
    last = drawPath(edit, p.d, home, single ? x : 0, single ? y : 0, scale, {
      name: single ? name : p.photo ? 'Image' : 'Vector', lockRatio: single || undefined,
      fills: p.fill ? [solid(p.fill)] : [], strokes: p.stroke ? [{ ...solid(p.stroke), id: newId() }] : [], strokeWidth: (p.width ?? 1) * scale,
      ...(p.stroke ? { strokeCap: p.round ? 'round' as const : 'butt' as const, strokeJoin: 'round' as const } : {}),
      ...(p.photo ? { placeholder: true } : {}),
    }, p.evenOdd);
  }
  return single ? last : home;
}
