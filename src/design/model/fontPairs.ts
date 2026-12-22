import { hasChildren, newId, createNode, solid, type Edit } from './document.ts';
import { withoutKeys } from './richText.ts';
import type { DesignNode } from './types.ts';

/** A heading font and one that reads well under it. All from Google Fonts, under the OFL. */
export interface FontPair { id: string; heading: { family: string; weight: number; italic?: boolean; spacing?: number }; body: { family: string; weight: number }; en: string; idn: string }

export const FONT_PAIRS: FontPair[] = [
  { id: 'studio', heading: { family: 'Bricolage Grotesque', weight: 800, spacing: -0.03 }, body: { family: 'DM Sans', weight: 400 }, en: 'Friendly studio', idn: 'Studio yang ramah' },
  { id: 'editorial', heading: { family: 'Playfair Display', weight: 700, spacing: -0.01 }, body: { family: 'Lora', weight: 400 }, en: 'Magazine', idn: 'Majalah' },
  { id: 'warm', heading: { family: 'Fraunces', weight: 600, spacing: -0.02 }, body: { family: 'Instrument Sans', weight: 400 }, en: 'Warm and crafted', idn: 'Hangat dan rapi' },
  { id: 'tech', heading: { family: 'Space Grotesk', weight: 700, spacing: -0.02 }, body: { family: 'Inter', weight: 400 }, en: 'Clear and technical', idn: 'Jelas dan teknis' },
  { id: 'loud', heading: { family: 'Archivo', weight: 900, spacing: -0.03 }, body: { family: 'Archivo', weight: 400 }, en: 'Loud poster', idn: 'Poster lantang' },
  { id: 'wide', heading: { family: 'Syne', weight: 800, spacing: -0.02 }, body: { family: 'Manrope', weight: 400 }, en: 'Wide and modern', idn: 'Lebar dan modern' },
  { id: 'calm', heading: { family: 'Outfit', weight: 600 }, body: { family: 'Plus Jakarta Sans', weight: 400 }, en: 'Calm app', idn: 'Aplikasi yang tenang' },
  { id: 'classic', heading: { family: 'Cormorant', weight: 600 }, body: { family: 'EB Garamond', weight: 400 }, en: 'Classic book', idn: 'Buku klasik' },
  { id: 'wedding', heading: { family: 'Great Vibes', weight: 400 }, body: { family: 'Cormorant', weight: 500 }, en: 'Wedding', idn: 'Pernikahan' },
  { id: 'cafe', heading: { family: 'Style Script', weight: 400 }, body: { family: 'Lora', weight: 400 }, en: 'Café', idn: 'Kafe' },
  { id: 'note', heading: { family: 'Caveat', weight: 700 }, body: { family: 'DM Sans', weight: 400 }, en: 'Handwritten note', idn: 'Catatan tangan' },
  { id: 'code', heading: { family: 'JetBrains Mono', weight: 700, spacing: -0.03 }, body: { family: 'Inter', weight: 400 }, en: 'Code and data', idn: 'Kode dan data' },
  { id: 'soft', heading: { family: 'Playfair Display', weight: 500, italic: true }, body: { family: 'Manrope', weight: 400 }, en: 'Soft and elegant', idn: 'Lembut dan anggun' },
  { id: 'headline', heading: { family: 'Anton', weight: 400 }, body: { family: 'Poppins', weight: 400 }, en: 'Tall headline', idn: 'Judul tinggi' },
  { id: 'film', heading: { family: 'Bebas Neue', weight: 400, spacing: 0.02 }, body: { family: 'Montserrat', weight: 400 }, en: 'Film title', idn: 'Judul film' },
  { id: 'news', heading: { family: 'DM Serif Display', weight: 400 }, body: { family: 'Source Sans 3', weight: 400 }, en: 'Newspaper', idn: 'Koran' },
];

const wear = (e: Edit, n: DesignNode, look: FontPair['heading'], heading: boolean): void => {
  e.patch(n.id, {
    textStyleId: undefined, runs: withoutKeys(n, ['fontFamily', 'fontWeight', 'italic']),
    textStyle: { ...n.textStyle!, fontFamily: look.family, fontWeight: look.weight, italic: !!look.italic, fontAxes: undefined, openType: undefined, ...(heading ? { letterSpacing: Math.round((look.spacing ?? 0) * n.textStyle!.fontSize * 10) / 10 } : {}) },
  });
};

/** Every text in these layers. The big ones are headings: more than half as big as the biggest. */
export function applyFontPair(e: Edit, ids: string[], pair: FontPair): number {
  const texts: DesignNode[] = [];
  const visit = (id: string) => { const n = e.nodes[id]; if (n?.type === 'text' && !texts.includes(n)) texts.push(n); else if (n && hasChildren(n)) e.children(id).forEach((k) => visit(k.id)); };
  ids.forEach(visit);
  if (!texts.length) return 0;
  const sizes = texts.map((n) => n.textStyle!.fontSize);
  const most = Math.max(...sizes);
  const mixed = Math.min(...sizes) <= most * 0.6;
  for (const n of texts) { const heading = mixed ? n.textStyle!.fontSize > most * 0.6 : most >= 28; wear(e, n, heading ? pair.heading : pair.body, heading); }
  return texts.length;
}

/** A heading with a line under it, in a frame that keeps them apart however long they get. `size` is how big the heading is. */
export function insertFontPair(e: Edit, pair: FontPair, parentId: string, x: number, y: number, size: number, heading: string, body: string, color = '#16161A'): string {
  const width = size * 8;
  const box = e.insert(createNode('frame', {
    parentId, order: e.topOrder(parentId), name: pair.en, x, y, width, height: size * 2, fills: [], clip: false, sizeY: 'hug',
    layout: { direction: 'column', gap: Math.round(size * 0.2), padding: [0, 0, 0, 0], justify: 'start', align: 'start', wrap: false },
  })).id;
  for (const [text, fontSize, lineHeight, name] of [[heading, size, 1.1, 'Heading'], [body, Math.max(8, Math.round(size * 0.36)), 1.45, 'Body']] as const) {
    e.insert(createNode('text', {
      parentId: box, order: e.topOrder(box), name, width, height: fontSize * lineHeight, text, textResize: 'auto-height', sizeX: 'fill', fills: [{ ...solid(color), id: newId() }],
      textStyle: { ...createNode('text', { parentId, order: 'V' }).textStyle!, fontSize, lineHeight },
    }));
  }
  applyFontPair(e, [box], pair);
  return box;
}
