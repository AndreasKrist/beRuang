import { createNode, solid } from '../../src/design/model/document.ts';
import { addTextStyle } from '../../src/design/model/styles.ts';

/*
 * A landing page of 1440 wide, put together like the ones people make: a hero with three tilted phones, numbers with
 * their labels, cards. `flat` puts everything loose in one frame, otherwise each section is a frame of its own.
 */
export function desktopLanding(e, page, { flat = false } = {}) {
  const put = (type, parentId, props) => e.insert(createNode(type, { parentId, order: e.topOrder(parentId), ...props })).id;
  const words = (parentId, x, y, text, fontSize, props = {}) => put('text', parentId, { x, y, text, height: Math.round(fontSize * 1.25), width: Math.round(text.length * fontSize * 0.55), ...props, textStyle: { fontSize, lineHeight: 1.25, ...props.textStyle } });
  const ink = [solid('#16161A')]; const white = [solid('#FFFFFF')]; const violet = [solid('#6C3BF5')];
  const big = addTextStyle(e, 'Bricolage Grotesque 80', { fontFamily: 'Inter', fontWeight: 700, fontSize: 72, lineHeight: 1.05, letterSpacing: -2, italic: false });
  const root = put('frame', page, { name: 'L1 · Landing desktop', width: 1440, height: 6240, fills: [solid('#FAF7F0')] });
  const section = (name, y, height, fills) => {
    if (!flat) return [put('frame', root, { name, x: 0, y, width: 1440, height, fills }), 0];
    put('rectangle', root, { name, x: 0, y, width: 1440, height, fills });
    return [root, y];
  };
  const phone = (parentId, x, y, rotation, name = 'Reels feed') => {
    const f = put('frame', parentId, { name, x, y, width: 300, height: 620, rotation, cornerRadius: 40, fills: ink, clip: true });
    put('rectangle', f, { name: 'Photo', x: 10, y: 10, width: 280, height: 600, cornerRadius: 30, fills: [solid('#FF5626')] });
    const rail = put('frame', f, { name: 'Actions', x: 236, y: 300, width: 44, height: 200, fills: [], layout: { direction: 'column', gap: 16, padding: [0, 0, 0, 0], justify: 'start', align: 'center', wrap: false } });
    for (const t of ['12k', '340', 'Send']) { const one = put('frame', rail, { name: t, width: 40, height: 48, fills: [], layout: { direction: 'column', gap: 4, padding: [0, 0, 0, 0], justify: 'start', align: 'center', wrap: false } }); put('ellipse', one, { width: 28, height: 28, fills: white }); put('text', one, { text: t, width: 24, height: 14, fills: white, textStyle: { fontSize: 11 } }); }
    const bar = put('frame', f, { name: 'Tab bar', x: 10, y: 550, width: 280, height: 60, fills: white, layout: { direction: 'row', gap: 20, padding: [10, 24, 10, 24], justify: 'between', align: 'center', wrap: false } });
    for (let i = 0; i < 5; i++) put('ellipse', bar, { name: i === 2 ? 'Plus' : `Tab ${i}`, width: 28, height: 28, fills: i === 2 ? violet : ink });
    return f;
  };
  const button = (parentId, x, y, text) => { const b = put('frame', parentId, { name: text, x, y, width: 190, height: 60, cornerRadius: 16, fills: ink }); words(b, 52, 19, text, 18, { fills: white }); put('ellipse', b, { x: 16, y: 18, width: 24, height: 24, fills: white }); return b; };

  const [hero, h] = section('Hero', 0, 900, [solid('#D9CCFF')]);
  put('ellipse', hero, { name: 'Glow', x: 760, y: h + 60, width: 760, height: 760, fills: [solid('#FFC928')], opacity: 0.5, effects: [{ id: 'g', type: 'layer-blur', visible: true, blur: 80 }] });
  words(hero, 120, h + 34, 'Loopin', 28, { name: 'Logo', width: 90 });
  ['Fitur', 'Kreator', 'Cerita', 'Harga', 'Bantuan'].forEach((t, i) => words(hero, 480 + i * 100, h + 40, t, 16, { name: `Link ${t}`, width: 60 }));
  const cta = put('frame', hero, { name: 'Unduh', x: 1190, y: h + 26, width: 130, height: 48, cornerRadius: 24, fills: ink }); words(cta, 32, 13, 'Unduh', 16, { fills: white, width: 60 });
  const badge = put('frame', hero, { name: 'Badge', x: 120, y: h + 190, width: 230, height: 36, cornerRadius: 18, fills: white }); words(badge, 16, 9, 'Baru: video 60 detik', 14, { width: 180 });
  words(hero, 120, h + 232, 'Cerita kecil yang bikin ketagihan', 72, { name: 'Title', width: 600, height: 230, textResize: 'auto-height', textStyleId: big, textStyle: { lineHeight: 1.05 } });
  words(hero, 120, h + 470, 'Rekam, potong, dan bagikan video pendek bersama teman dekatmu tanpa ribet.', 20, { name: 'Lead', width: 520, height: 60, textResize: 'auto-height' });
  button(hero, 120, h + 570, 'App Store'); button(hero, 330, h + 570, 'Google Play');
  const rating = put('frame', hero, { name: 'Rating', x: 120, y: h + 654, width: 300, height: 24, fills: [] }); words(rating, 0, 2, '4,8 dari 120 ribu ulasan', 15, { width: 200 });
  phone(hero, 760, h + 190, -10); phone(hero, 1090, h + 190, 10); phone(hero, 925, h + 130, 0);

  const [stats, s] = section('Stats', 900, 300, ink);
  [['2,4 jt', 'kreator aktif tiap bulan'], ['68%', 'menonton sampai habis'], ['15 dtk', 'untuk video pertama'], ['4,8/5', 'rata-rata ulasan']].forEach(([n, l], i) => {
    words(stats, 120 + i * 310, s + 90, n, 56, { name: `Number ${i}`, width: 240, height: 70, fills: white });
    words(stats, 120 + i * 310, s + 168, l, 18, { name: `Label ${i}`, width: 250, height: 24, fills: white, textResize: 'auto-height' });
    if (i) put('rectangle', stats, { name: 'Divider', x: 90 + i * 310, y: s + 90, width: 1, height: 100, fills: white });
  });

  const [features, f] = section('Features', 1200, 2240, [solid('#FAF7F0')]);
  words(features, 370, f + 100, 'Semua yang kamu butuhkan', 56, { name: 'Features title', width: 700, height: 70, textStyle: { align: 'center' } });
  for (let i = 0; i < 6; i++) {
    const card = put('frame', features, { name: `Feature ${i}`, x: 120 + (i % 3) * 408, y: f + 240 + Math.floor(i / 3) * 520, width: 384, height: 488, cornerRadius: 28, fills: white });
    phone(card, 42, 180, 0, 'Screen').toString();
    words(card, 28, 28, `Fitur nomor ${i + 1}`, 28, { width: 300 });
    words(card, 28, 72, 'Penjelasan pendek tentang fitur ini, cukup dua baris saja.', 16, { width: 320, height: 48, textResize: 'auto-height' });
  }
  for (let i = 0; i < 2; i++) {
    const wide = put('frame', features, { name: `Wide ${i}`, x: 120 + i * 612, y: f + 1300, width: 588, height: 420, cornerRadius: 28, fills: violet });
    words(wide, 40, 40, 'Kolaborasi langsung', 36, { width: 400, fills: white });
    words(wide, 40, 100, 'Edit bareng teman dalam satu layar, di mana pun mereka berada.', 18, { width: 420, height: 50, fills: white, textResize: 'auto-height' });
    put('rectangle', wide, { name: 'Shot', x: 40, y: 200, width: 508, height: 180, cornerRadius: 16, fills: white });
  }

  const [quote, q] = section('Quotes', 3440, 900, white);
  words(quote, 120, q + 100, 'Kata mereka', 48, { name: 'Quotes title', width: 500 });
  for (let i = 0; i < 3; i++) { const c = put('frame', quote, { name: `Quote ${i}`, x: 120 + i * 408, y: q + 220, width: 384, height: 260, cornerRadius: 24, fills: [solid('#FFC928')] }); words(c, 28, 28, 'Aplikasi ini bikin aku berani mulai cerita setiap hari.', 20, { width: 320, height: 100, textResize: 'auto-height' }); words(c, 28, 200, `Orang ${i}`, 16); }

  const [last, l] = section('Call', 4340, 1300, [solid('#14B87A')]);
  words(last, 320, l + 200, 'Mulai cerita pertamamu', 64, { name: 'Call title', width: 800, height: 80, textStyle: { align: 'center' } });
  button(last, 520, l + 330, 'App Store'); button(last, 730, l + 330, 'Google Play');
  phone(last, 570, l + 500, 0);

  const [foot, o] = section('Footer', 5640, 600, ink);
  words(foot, 120, o + 80, 'Loopin', 28, { fills: white, width: 90 });
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) words(foot, 520 + c * 210, o + 80 + r * 36, r ? `Tautan ${c}${r}` : `Kolom ${c}`, 16, { name: r ? `Tautan ${c}${r}` : `Kolom ${c}`, fills: white, width: 100 });
  return root;
}
