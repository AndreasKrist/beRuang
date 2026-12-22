import { createNode, newId, solid, type Edit } from './document.ts';
import { drawPath } from './drawPath.ts';
import { insertTable } from './table.ts';
import type { AutoLayout, DesignNode } from './types.ts';

/*
 * More of the Starter UI Kit: forms, tables, navigation, shop and phone screens. Built with the same few
 * helpers, so spacing, corners and colors match. Every item is a component made of auto layout.
 */

export type MoreKitId = 'checkbox' | 'radio' | 'switch' | 'select' | 'search-bar' | 'login-form' | 'contact-form' | 'data-table' | 'pagination' | 'breadcrumb' | 'sidebar' | 'footer'
  | 'product-card' | 'product-grid' | 'pricing-card' | 'toast' | 'mobile-header' | 'mobile-list';
export const MORE_KIT: { id: MoreKitId; name: string; sizeLabel: string; category: 'Forms' | 'Tables' | 'Navigation' | 'Shop' | 'Phone' | 'Feedback' }[] = [
  { id: 'checkbox', name: 'Checkboxes', sizeLabel: '240 × 84', category: 'Forms' }, { id: 'radio', name: 'Radio buttons', sizeLabel: '240 × 84', category: 'Forms' }, { id: 'switch', name: 'Switches', sizeLabel: '280 × 72', category: 'Forms' },
  { id: 'select', name: 'Select field', sizeLabel: '280 × 70', category: 'Forms' }, { id: 'search-bar', name: 'Search bar', sizeLabel: '320 × 46', category: 'Forms' }, { id: 'login-form', name: 'Sign-in form', sizeLabel: '360 × 380', category: 'Forms' }, { id: 'contact-form', name: 'Contact form', sizeLabel: '480 × 420', category: 'Forms' },
  { id: 'data-table', name: 'Data table', sizeLabel: '640 × 200', category: 'Tables' }, { id: 'pagination', name: 'Pagination', sizeLabel: 'Auto hug', category: 'Navigation' }, { id: 'breadcrumb', name: 'Breadcrumb', sizeLabel: 'Auto hug', category: 'Navigation' },
  { id: 'sidebar', name: 'Sidebar menu', sizeLabel: '240 × 420', category: 'Navigation' }, { id: 'footer', name: 'Website footer', sizeLabel: '1200 × 260', category: 'Navigation' },
  { id: 'product-card', name: 'Product card', sizeLabel: '260 × 360', category: 'Shop' }, { id: 'product-grid', name: 'Product list (phone)', sizeLabel: '390 × 620', category: 'Phone' }, { id: 'pricing-card', name: 'Pricing card', sizeLabel: '300 × 380', category: 'Shop' },
  { id: 'toast', name: 'Notice', sizeLabel: '360 × 64', category: 'Feedback' }, { id: 'mobile-header', name: 'Phone header', sizeLabel: '390 × 56', category: 'Phone' }, { id: 'mobile-list', name: 'Phone list', sizeLabel: '390 × 260', category: 'Phone' },
];
export const isMoreKit = (id: string): id is MoreKitId => MORE_KIT.some((k) => k.id === id);

const INK = '#16161A', BLUE = '#2653F5', LINE = '#D5CEBE', MUTED = '#6A665E', SOFT = '#F3F1EC', WHITE = '#FFFFFF';
const ICONS = {
  search: 'M21 21l-4.34-4.34M3 11a8 8 0 1 0 16 0a8 8 0 1 0 -16 0', down: 'M6 9l6 6 6-6', check: 'M20 6L9 17l-5-5', left: 'M15 18l-6-6 6-6', right: 'M9 18l6-6-6-6', home: 'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z',
  folder: 'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z', user: 'M20 21a8 8 0 0 0-16 0M8 7a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', bag: 'M6 7h12l1.5 14h-15ZM9 10V6a3 3 0 0 1 6 0v4', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18',
};
type Words = string | [string, string];

export function insertMoreKitItem(edit: Edit, id: MoreKitId, parentId: string, x: number, y: number, lang = 'en'): string {
  const t = (w: Words): string => (typeof w === 'string' ? w : w[lang === 'id' ? 1 : 0]);
  let home = parentId;
  const add = (type: DesignNode['type'], props: Partial<DesignNode>) => edit.insert(createNode(type, { parentId: home, order: edit.topOrder(home), ...props })).id;
  type Box = Partial<Omit<AutoLayout, 'padding'>> & { pad?: number | [number, number] | AutoLayout['padding']; w?: number | 'fill'; h?: number; fill?: string; line?: string; r?: number; name?: string; more?: Partial<DesignNode> };
  /** An auto layout; without a size it is as big as what is in it. */
  const box = (o: Box, inside: () => void): string => {
    const { pad = 0, w, h, fill, line, r = 0, name = 'Group', more, ...l } = o;
    const padding: AutoLayout['padding'] = typeof pad === 'number' ? [pad, pad, pad, pad] : pad.length === 2 ? [pad[0], pad[1], pad[0], pad[1]] : pad;
    const old = home;
    const made = add('frame', {
      name, width: typeof w === 'number' ? w : 100, height: h ?? 40, fills: fill ? [solid(fill)] : [], strokes: line ? [solid(line)] : [], strokeWidth: line ? 1.5 : 0, radius: [r, r, r, r], clip: false,
      layout: { direction: 'row', gap: 8, justify: 'start', align: 'center', wrap: false, ...l, padding }, ...(w === undefined ? { sizeX: 'hug' as const } : w === 'fill' ? { sizeX: 'fill' as const } : {}), ...(h === undefined ? { sizeY: 'hug' as const } : {}), ...more,
    });
    home = made;
    inside();
    home = old;
    return made;
  };
  const text = (words: Words, size = 14, o: { w?: number; c?: string; fill?: boolean; name?: string; align?: 'left' | 'center' } = {}) => {
    const s = t(words);
    const base = createNode('text', { parentId: home, order: 'V' });
    return add('text', { name: o.name ?? s.slice(0, 24), text: s, width: Math.max(20, s.length * size * 0.56), height: size * 1.4, textResize: o.fill ? 'auto-height' : 'auto-width', ...(o.fill ? { sizeX: 'fill' as const } : {}), fills: [solid(o.c ?? INK)], textStyle: { ...base.textStyle!, fontFamily: 'Plus Jakarta Sans', fontSize: size, fontWeight: o.w ?? 500, lineHeight: 1.4, align: o.align ?? 'left' } });
  };
  const icon = (name: keyof typeof ICONS, size = 18, color = INK) => {
    const old = home;
    home = add('frame', { name: `Icon / ${name}`, width: size, height: size, fills: [], clip: false });
    drawPath(edit, ICONS[name], home, 0, 0, size / 24, { name: 'Vector', fills: [], strokes: [solid(color)], strokeWidth: (2 * size) / 24, strokeCap: 'round', strokeJoin: 'round' });
    home = old;
  };
  const photo = (w: number, h: number, r: number, fill = '#E4DDCF', more: Partial<DesignNode> = {}) => add('rectangle', { name: 'Image', width: w, height: h, radius: [r, r, r, r], fills: [solid(fill)], placeholder: true, ...more });
  const button = (words: Words, o: { w?: 'fill'; ghost?: boolean; size?: number } = {}) => box({ name: 'Button', pad: [10, 18], r: 10, justify: 'center', fill: o.ghost ? WHITE : BLUE, line: o.ghost ? INK : undefined, w: o.w }, () => text(words, o.size ?? 14, { w: 600, c: o.ghost ? INK : WHITE, name: 'Label' }));
  const field = (label: Words, hint: Words, end?: keyof typeof ICONS, high?: number) => box({ name: 'Field', direction: 'column', gap: 6, align: 'start', w: 'fill' }, () => {
    text(label, 13, { w: 600, name: 'Label' });
    box({ name: 'Field Box', w: 'fill', h: high ?? 42, pad: [10, 12], r: 10, fill: WHITE, line: LINE, align: high ? 'start' : 'center', justify: 'between' }, () => { text(hint, 14, { w: 400, c: '#78746A', name: 'Placeholder' }); if (end) icon(end, 18, MUTED); });
  });
  const root = (o: Box, inside: () => void) => box({ ...o, more: { x, y, component: true, ...o.more } }, inside);
  const shadow = (sy: number, blur: number, opacity: number): Partial<DesignNode> => ({ effects: [{ id: newId(), type: 'drop-shadow', visible: true, color: INK, opacity, x: 0, y: sy, blur }] });
  const price = (n: string) => text(n, 17, { w: 800, name: 'Price' });

  switch (id) {
    case 'checkbox': return root({ name: 'Checkboxes', direction: 'column', gap: 12, align: 'start', w: 240 }, () => {
      ([[['Send me updates', 'Kirimi aku kabar'], true], [['Remember this device', 'Ingat perangkat ini'], false]] as [Words, boolean][]).forEach(([w, on]) => box({ name: 'Checkbox', gap: 10 }, () => { box({ name: 'Box', w: 20, h: 20, r: 6, justify: 'center', fill: on ? BLUE : WHITE, line: on ? BLUE : LINE }, () => { if (on) icon('check', 14, WHITE); }); text(w); }));
    });
    case 'radio': return root({ name: 'Radio Buttons', direction: 'column', gap: 12, align: 'start', w: 240 }, () => {
      ([[['Pick up at the shop', 'Ambil di toko'], true], [['Deliver to my home', 'Antar ke rumah'], false]] as [Words, boolean][]).forEach(([w, on]) => box({ name: 'Radio', gap: 10 }, () => { box({ name: 'Circle', w: 20, h: 20, r: 10, justify: 'center', fill: WHITE, line: on ? BLUE : LINE }, () => { if (on) add('ellipse', { name: 'Dot', width: 10, height: 10, fills: [solid(BLUE)] }); }); text(w); }));
    });
    case 'switch': return root({ name: 'Switches', direction: 'column', gap: 14, align: 'start', w: 280 }, () => {
      ([[['Notifications', 'Notifikasi'], true], [['Dark theme', 'Tema gelap'], false]] as [Words, boolean][]).forEach(([w, on]) => box({ name: 'Switch', w: 'fill', justify: 'between' }, () => { text(w); box({ name: 'Track', w: 44, h: 26, r: 13, pad: [3, 3], justify: on ? 'end' : 'start', fill: on ? '#14B87A' : LINE }, () => add('ellipse', { name: 'Knob', width: 20, height: 20, fills: [solid(WHITE)] })); }));
    });
    case 'select': return root({ name: 'Select Field', direction: 'column', gap: 0, align: 'start', w: 280 }, () => field(['City', 'Kota'], ['Choose a city', 'Pilih kota'], 'down'));
    case 'search-bar': return root({ name: 'Search Bar', w: 320, h: 46, r: 23, pad: [0, 16], gap: 10, fill: SOFT }, () => { icon('search', 18, MUTED); text(['Search products', 'Cari produk'], 15, { w: 400, c: '#78746A' }); });
    case 'login-form': return root({ name: 'Sign-in Form', direction: 'column', gap: 16, align: 'start', w: 360, pad: 28, r: 20, fill: WHITE, line: INK, more: shadow(8, 24, 0.1) }, () => {
      text(['Welcome back', 'Selamat datang lagi'], 24, { w: 800 }); field('Email', 'you@email.com'); field(['Password', 'Kata sandi'], '••••••••'); button(['Sign in', 'Masuk'], { w: 'fill' }); text(['Forgot your password?', 'Lupa kata sandi?'], 13, { w: 600, c: BLUE });
    });
    case 'contact-form': return root({ name: 'Contact Form', direction: 'column', gap: 16, align: 'start', w: 480, pad: 28, r: 20, fill: '#FAF7F0' }, () => {
      text(['Send us a message', 'Kirim pesan ke kami'], 24, { w: 800 }); box({ name: 'Row', w: 'fill', gap: 14, align: 'start' }, () => { field(['Name', 'Nama'], ['Your name', 'Namamu']); field('Email', 'you@email.com'); }); field(['Message', 'Pesan'], ['How can we help?', 'Ada yang bisa kami bantu?'], undefined, 110); button(['Send message', 'Kirim pesan']);
    });
    case 'data-table': {
      const words: Words[][] = [[['Order', 'Pesanan'], ['Customer', 'Pelanggan'], ['Status', 'Status'], ['Total', 'Total']], ['#1042', 'Sinta', ['Paid', 'Lunas'], 'Rp 185.000'], ['#1041', 'Bagas', ['Sent', 'Dikirim'], 'Rp 92.000'], ['#1040', 'Dewi', ['Waiting', 'Menunggu'], 'Rp 240.000']];
      const made = insertTable(edit, parentId, x, y, 640, 'Data Table', words.map((r) => r.map(t)), { header: true, borders: 'rows', line: '#E2DDD2', headFill: SOFT, headText: INK });
      edit.patch(made, { component: true });
      return made;
    }
    case 'pagination': return root({ name: 'Pagination', gap: 6 }, () => {
      const cell = (inside: () => void, on = false) => box({ name: on ? 'Page (current)' : 'Page', w: 36, h: 36, r: 9, justify: 'center', fill: on ? INK : WHITE, line: on ? INK : LINE }, inside);
      cell(() => icon('left', 16)); ['1', '2', '3', '…', '9'].forEach((n) => cell(() => text(n, 14, { w: 600, c: n === '2' ? WHITE : INK }), n === '2')); cell(() => icon('right', 16));
    });
    case 'breadcrumb': return root({ name: 'Breadcrumb', gap: 8 }, () => { text(['Home', 'Beranda'], 14, { c: MUTED }); icon('right', 14, MUTED); text(['Shop', 'Toko'], 14, { c: MUTED }); icon('right', 14, MUTED); text(['Mugs', 'Cangkir'], 14, { w: 700 }); });
    case 'sidebar': return root({ name: 'Sidebar', direction: 'column', gap: 6, align: 'start', w: 240, h: 420, pad: [20, 14], fill: '#FAF7F0', line: '#E2DDD2' }, () => {
      box({ name: 'Brand', pad: [4, 10, 14, 10] }, () => text('beRuang', 19, { w: 800 }));
      ([['home', ['Home', 'Beranda']], ['folder', ['Projects', 'Proyek']], ['bag', ['Orders', 'Pesanan']], ['user', ['Customers', 'Pelanggan']]] as [keyof typeof ICONS, Words][]).forEach(([i, w], k) => box({ name: 'Menu Item', w: 'fill', gap: 10, pad: [10, 10], r: 10, fill: k ? undefined : '#E3EAFF' }, () => { icon(i, 18, k ? MUTED : BLUE); text(w, 14, { w: 600, c: k ? INK : '#1334B5' }); }));
    });
    case 'footer': return root({ name: 'Footer', direction: 'column', gap: 36, align: 'start', w: 1200, pad: [48, 56], fill: INK }, () => {
      box({ name: 'Columns', w: 'fill', gap: 40, align: 'start', justify: 'between' }, () => {
        box({ name: 'About', direction: 'column', gap: 10, align: 'start', w: 340 }, () => { text('beRuang', 24, { w: 800, c: WHITE }); text(['A calm place for ideas, notes and designs.', 'Tempat yang tenang untuk ide, catatan, dan desain.'], 14, { w: 400, c: '#D5CEBE', fill: true }); });
        ([[['Product', 'Produk'], [['Features', 'Fitur'], ['Pricing', 'Harga'], ['Templates', 'Template']]], [['Company', 'Perusahaan'], [['About', 'Tentang'], ['Blog', 'Blog'], ['Careers', 'Karier']]], [['Help', 'Bantuan'], [['Guides', 'Panduan'], ['Contact', 'Kontak'], ['Status', 'Status']]]] as [Words, Words[]][]).forEach(([h, items]) => box({ name: t(h), direction: 'column', gap: 10, align: 'start' }, () => { text(h, 13, { w: 700, c: '#FFC928' }); items.forEach((i) => text(i, 14, { w: 400, c: WHITE })); }));
      });
      text(['© 2026 beRuang. Made in Indonesia.', '© 2026 beRuang. Dibuat di Indonesia.'], 13, { w: 400, c: '#A9A49A' });
    });
    case 'product-card': return root({ name: 'Product Card', direction: 'column', gap: 10, align: 'start', w: 260, pad: 12, r: 18, fill: WHITE, line: '#E2DDD2' }, () => {
      photo(236, 220, 12, '#E4DDCF', { sizeX: 'fill' }); text(['Clay mug', 'Cangkir tanah liat'], 16, { w: 700 }); text(['Handmade, 300 ml', 'Buatan tangan, 300 ml'], 13, { w: 400, c: MUTED });
      box({ name: 'Bottom', w: 'fill', justify: 'between' }, () => { price('Rp 85.000'); box({ name: 'Add', w: 38, h: 38, r: 19, justify: 'center', fill: INK }, () => icon('plus', 18, WHITE)); });
    });
    case 'product-grid': return root({ name: 'Product List', direction: 'column', gap: 14, align: 'start', w: 390, pad: [16, 16], fill: '#FAF7F0' }, () => {
      text(['New this week', 'Baru minggu ini'], 20, { w: 800 });
      [0, 1].forEach((r) => box({ name: 'Row', w: 'fill', gap: 12, align: 'start' }, () => [0, 1].forEach((c) => box({ name: 'Product', direction: 'column', gap: 6, align: 'start', w: 'fill', pad: 8, r: 14, fill: WHITE }, () => { photo(157, 150, 10, [['#E4DDCF', '#D5DEFF'], ['#FFD9CC', '#CFF3E3']][r][c], { sizeX: 'fill' }); text([[['Mug', 'Cangkir'], ['Plate', 'Piring']], [['Vase', 'Vas'], ['Bowl', 'Mangkuk']]][r][c] as Words, 14, { w: 600 }); text(['Rp 85.000', 'Rp 64.000', 'Rp 120.000', 'Rp 72.000'][r * 2 + c], 14, { w: 800 }); }))));
    });
    case 'pricing-card': return root({ name: 'Pricing Card', direction: 'column', gap: 16, align: 'start', w: 300, pad: 26, r: 20, fill: WHITE, line: INK, more: shadow(10, 28, 0.12) }, () => {
      text('Studio', 16, { w: 700, c: BLUE }); box({ name: 'Price Row', gap: 6, align: 'end' }, () => { text('Rp 49.000', 30, { w: 800 }); text(['a month', 'per bulan'], 13, { c: MUTED }); });
      ([['Unlimited designs', 'Desain tanpa batas'], ['Your own fonts', 'Font milikmu sendiri'], ['Shared spaces', 'Ruang bersama']] as Words[]).forEach((w) => box({ name: 'Feature', gap: 8 }, () => { icon('check', 16, '#0B8A5A'); text(w, 14, { w: 400 }); })); button(['Choose Studio', 'Pilih Studio'], { w: 'fill' });
    });
    case 'toast': return root({ name: 'Notice', w: 360, pad: [14, 16], gap: 12, r: 14, fill: INK, justify: 'between', more: shadow(8, 24, 0.2) }, () => { box({ name: 'Message', gap: 10 }, () => { icon('check', 18, '#14B87A'); text(['Your changes are saved', 'Perubahanmu tersimpan'], 14, { w: 600, c: WHITE }); }); icon('close', 16, '#D5CEBE'); });
    case 'mobile-header': return root({ name: 'Phone Header', w: 390, h: 56, pad: [0, 16], justify: 'between', fill: WHITE }, () => { icon('left', 22); text(['Your cart', 'Keranjangmu'], 16, { w: 700 }); icon('bag', 20); });
    default: return root({ name: 'Phone List', direction: 'column', gap: 0, align: 'start', w: 390, fill: WHITE }, () => {
      ([[['Sinta Ayu', 'Sinta Ayu'], ['See you at nine!', 'Sampai jumpa jam sembilan!']], [['Studio group', 'Grup studio'], ['The poster is ready', 'Posternya sudah jadi']], [['Bagas', 'Bagas'], ['Thank you so much', 'Terima kasih banyak']]] as [Words, Words][]).forEach(([a, b], i) => box({ name: 'List Item', w: 'fill', pad: [12, 16], gap: 12 }, () => {
        photo(44, 44, 22, ['#D5DEFF', '#FFD9CC', '#CFF3E3'][i]); box({ name: 'Words', direction: 'column', gap: 2, align: 'start', w: 'fill' }, () => { text(a, 15, { w: 700 }); text(b, 13, { w: 400, c: MUTED }); }); icon('right', 16, MUTED);
      }));
    });
  }
}
