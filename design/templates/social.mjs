import { grad, make } from './kit.mjs';
const INK = '#16161A', CREAM = '#FAF7F0', BLUE = '#2653F5', RED = '#FF5626', SUN = '#FFC928', MINT = '#14B87A', PINK = '#EC3D96';

export default [
  make('ig-sale', 'ig-post', ['Weekend sale', 'Promo akhir pekan'], 1080, 1080, SUN, (d) => {
    d.el('badge-burst', 500, 500, 580, { fill: RED });
    d.photo(80, 350, 500, 650, { shape: 'rectangle', r: 40, tint: '#F2B200' });
    d.text(76, 60, 930, ['Weekend\nsale', 'Promo\nakhir pekan'], { f: 'Bricolage Grotesque', s: 150, w: 800, lh: 0.9, ls: -5 });
    d.text(610, 650, 360, ['up to', 'hingga'], { f: 'Bricolage Grotesque', s: 48, w: 700, c: CREAM, a: 'center' });
    d.text(570, 690, 440, '50%', { f: 'Bricolage Grotesque', s: 170, w: 800, c: CREAM, a: 'center', lh: 1, ls: -6 });
    d.text(610, 870, 360, ['Sat & Sun only', 'Sabtu & Minggu saja'], { s: 34, w: 600, c: CREAM, a: 'center' });
  }),
  make('ig-quote', 'ig-post', ['Quiet quote', 'Kutipan tenang'], 1080, 1080, '#23352B', (d) => {
    d.el('blob-pebble', -180, 560, 760, { fill: '#2E4739' });
    d.el('bubble-quote', 90, 110, 130, { fill: SUN });
    d.text(90, 300, 880, ['Small steps still move you forward.', 'Langkah kecil tetap membawamu maju.'], { f: 'Fraunces', s: 104, w: 500, c: CREAM, lh: 1.08, ls: -2 });
    d.line(90, 900, 210, 900, SUN, 5);
    d.text(90, 930, 700, ['— a note to yourself', '— catatan untuk dirimu'], { f: 'Caveat', s: 50, w: 600, c: '#C9D6CC' });
  }),
  make('ig-product', 'ig-post', ['New arrival', 'Produk baru'], 1080, 1080, '#F3E9DF', (d) => {
    d.el('blob-arch', 220, 170, 640, { fill: '#E3BFA6' });
    d.photo(320, 300, 440, 510, { r: [220, 220, 0, 0], tint: '#CFA88C' });
    d.text(70, 60, 940, ['new arrival', 'baru datang'], { f: 'Playfair Display', s: 92, it: true, c: '#5B2E1C', a: 'center' });
    d.flow(270, 850, 540, null, { dir: 'row', gap: 20, justify: 'center', align: 'center' }, () => { ['#5B2E1C', '#B5673F', '#E3BFA6', '#F7F2EC'].forEach((c) => d.oval(0, 0, 44, 44, c, { stroke: '#5B2E1C', sw: 2 })); });
    d.text(70, 930, 940, ['Handmade clay mug  ·  Rp 85.000', 'Cangkir tanah liat  ·  Rp 85.000'], { s: 36, w: 600, c: '#5B2E1C', a: 'center' });
  }),
  make('ig-tips', 'ig-post', ['Five tips', 'Lima tips'], 1080, 1350, BLUE, (d) => {
    d.text(70, 50, 300, '5', { f: 'Bricolage Grotesque', s: 460, w: 800, c: SUN, lh: 0.9 });
    d.text(370, 130, 660, ['ways to\nstart your\nmorning well', 'cara memulai\npagi dengan\nlebih baik'], { f: 'Bricolage Grotesque', s: 92, w: 700, c: CREAM, lh: 1, ls: -2 });
    d.flow(70, 520, 940, null, { gap: 22 }, () => {
      [['sun', ['Open the curtains first', 'Buka tirai lebih dulu']], ['droplet', ['Drink a glass of water', 'Minum segelas air']], ['list-checks', ['Write down three tasks', 'Tulis tiga tugas']], ['footprints', ['Walk for ten minutes', 'Jalan sepuluh menit']], ['phone-off', ['Keep your phone away', 'Jauhkan ponselmu']]].forEach(([icon, words], i) => {
        d.flow(0, 0, 940, 124, { dir: 'row', gap: 28, pad: [0, 32, 0, 28], align: 'center', fill: CREAM, r: 28, name: `Tip ${i + 1}` }, () => {
          d.frame(0, 0, 72, 72, [SUN, MINT, '#FFB3D6', RED, '#BFD0FF'][i], { r: 36 }, () => d.icon(icon, 18, 18, 36, INK));
          d.text(0, 0, 700, words, { s: 42, w: 600, grow: true });
        });
      });
    });
    d.text(70, 1262, 940, ['save this for tomorrow', 'simpan untuk besok'], { f: 'Caveat', s: 48, w: 600, c: CREAM, a: 'center' });
  }),
  make('ig-coffee', 'ig-post', ['Coffee of the week', 'Kopi minggu ini'], 1080, 1080, '#3B2418', (d) => {
    d.tex('texture-grunge', 0, 0, 1080, 1080, { blend: 'soft-light', o: 0.5 });
    d.oval(430, 210, 800, 800, '#C98B4B');
    d.photo(500, 280, 660, 660, { shape: 'ellipse', tint: '#E7C79F' });
    d.text(70, 80, 700, ['coffee of\nthe week', 'kopi\nminggu ini'], { f: 'Style Script', s: 150, c: '#FBEBD3', lh: 0.9, tags: { swsh: 1 } });
    d.line(70, 500, 370, 500, '#C98B4B', 3);
    d.text(70, 530, 350, ['Gayo, washed.\nCitrus, honey,\nbrown sugar.', 'Gayo, proses basah.\nJeruk, madu,\ngula aren.'], { f: 'Lora', s: 40, c: '#FBEBD3', lh: 1.35 });
    d.text(70, 930, 400, 'Rp 28k', { f: 'Bricolage Grotesque', s: 76, w: 800, c: SUN });
  }),

  make('story-sale', 'story', ['Flash sale', 'Flash sale'], 1080, 1920, PINK, (d) => {
    d.el('blob-petals', -240, 1180, 1000, { fill: '#D42A81' });
    d.photo(140, 640, 800, 800, { r: 400, tint: '#FFC2DF' });
    d.text(40, 170, 1000, 'FLASH\nSALE', { f: 'Archivo', s: 250, w: 900, c: CREAM, lh: 0.86, a: 'center', ls: -8 });
    d.el('badge-spiky', 640, 1220, 340, { fill: SUN, rot: 12 });
    d.text(670, 1308, 280, ['24 hours\nonly', 'cuma\n24 jam'], { f: 'Bricolage Grotesque', s: 56, w: 800, a: 'center', lh: 1.02, rot: 12 });
    d.flow(290, 1620, 500, 130, { dir: 'row', justify: 'center', align: 'center', gap: 16, fill: INK, r: 65, name: 'Button' }, () => { d.text(0, 0, null, ['Shop now', 'Belanja sekarang'], { s: 44, w: 700, c: CREAM }); d.icon('arrow-right', 0, 0, 44, CREAM); });
  }),
  make('story-question', 'story', ['Ask me anything', 'Tanya aku apa saja'], 1080, 1920, grad(160, '#FF9A6B', '#EC3D96', '#5B3DF5'), (d) => {
    d.photo(420, 330, 240, 240, { shape: 'ellipse', tint: '#FFFFFF', stroke: '#FFFFFF', sw: 10, align: 'outside' });
    d.text(90, 640, 900, ['Ask me\nanything', 'Tanya\napa saja'], { f: 'Syne', s: 124, w: 800, c: '#FFFFFF', a: 'center', lh: 1, ls: -4 });
    d.rect(110, 1080, 860, 300, '#FFFFFF', { r: 44, shadow: [20, 60, 0.25] });
    d.text(160, 1190, 760, ['Type your question…', 'Tulis pertanyaanmu…'], { s: 48, c: '#8A8577', a: 'center' });
    d.text(90, 1500, 900, ['I’ll answer tonight', 'aku jawab nanti malam'], { f: 'Caveat', s: 76, w: 600, c: '#FFFFFF', a: 'center' });
  }),
  make('story-event', 'story', ['Save the date', 'Catat tanggalnya'], 1080, 1920, '#EFE6D6', (d) => {
    d.el('blob-half', 40, -130, 1000, { fill: RED });
    d.el('blob-quarter', 700, 1540, 380, { fill: BLUE });
    d.oval(90, 1560, 190, 190, SUN);
    d.text(90, 700, 900, ['SAVE\nTHE DATE', 'SIMPAN\nTANGGAL'], { f: 'Archivo', s: 138, w: 900, lh: 0.95, ls: -4 });
    d.line(90, 1010, 990, 1010, INK, 4);
    d.text(90, 1040, 440, '24', { f: 'Archivo', s: 330, w: 900, c: BLUE, lh: 1, ls: -14 });
    d.text(540, 1090, 460, ['October\nSaturday\n7 PM', 'Oktober\nSabtu\n19.00'], { f: 'Archivo', s: 74, w: 700, lh: 1.12 });
    d.text(90, 1400, 900, ['Open house at the studio', 'Kunjungan terbuka di studio'], { s: 46, w: 500 });
  }),
  make('story-photo', 'story', ['Photo diary', 'Diari foto'], 1080, 1920, '#F6F1E7', (d) => {
    d.tex('texture-paper', 0, 0, 1080, 1920, { o: 0.9 });
    d.el('frame-tape', 90, 190, 760, { rot: -4 });
    d.el('frame-tape', 330, 900, 660, { rot: 5 });
    d.text(110, 60, 860, ['this week, in pictures', 'minggu ini, dalam gambar'], { f: 'Caveat', s: 84, w: 700, a: 'center' });
    d.el('sticker-flower', 820, 620, 200, { fills: ['#FFFFFF', SUN] });
    d.el('arrow-loop', 80, 1080, 220);
    d.text(90, 1600, 900, ['slow mornings,\nlong walks, good soup', 'pagi yang pelan,\njalan jauh, sup hangat'], { f: 'Caveat', s: 82, w: 600, a: 'center', lh: 1.1 });
  }),

  make('yt-tutorial', 'youtube', ['Tutorial', 'Tutorial'], 1280, 720, '#0F1B4C', (d) => {
    d.el('blob-1', 690, -30, 760, { fill: BLUE });
    d.photo(760, 90, 460, 630, { r: [230, 230, 0, 0], tint: '#8EA6FF' });
    d.text(60, 70, 720, ['Learn it in\n10 minutes', 'Bisa dalam\n10 menit'], { f: 'Bricolage Grotesque', s: 128, w: 800, c: '#FFFFFF', lh: 0.95, ls: -4 });
    d.flow(60, 380, null, null, { dir: 'row', pad: [16, 32, 16, 32], fill: SUN, r: 18, rot: -2 }, () => d.text(0, 0, null, ['step by step', 'langkah demi langkah'], { f: 'Bricolage Grotesque', s: 56, w: 800 }));
    d.oval(60, 560, 100, 100, RED);
    d.icon('play', 88, 588, 46, '#FFFFFF', 2.4);
    d.text(184, 580, 480, ['for beginners', 'untuk pemula'], { s: 46, w: 600, c: '#C9D3FF' });
  }),
  make('yt-vlog', 'youtube', ['Travel vlog', 'Vlog perjalanan'], 1280, 720, '#13363B', (d) => {
    d.photo(0, 0, 1280, 720, { tint: '#2B6F78' });
    d.rect(0, 0, 1280, 720, grad(90, '#0B2327E6', '#0B232700'));
    d.text(64, 120, 700, ['48 hours in', '48 jam di'], { f: 'Caveat', s: 96, w: 700, c: SUN });
    d.text(60, 220, 1200, 'BANDUNG', { f: 'Archivo', s: 190, w: 900, c: '#FFFFFF', lh: 1, ls: -8 });
    d.flow(64, 470, null, null, { dir: 'row', gap: 14, align: 'center', pad: [14, 26, 14, 22], fill: '#FFFFFF', r: 40 }, () => { d.icon('map-pin', 0, 0, 38, RED, 2.4); d.text(0, 0, null, ['food · hills · coffee', 'makan · bukit · kopi'], { s: 38, w: 700 }); });
    d.el('arrow-loop', 900, 420, 240, { fills: ['#FFFFFF', '#FFFFFF'] });
  }),
  make('yt-versus', 'youtube', ['This or that', 'Ini atau itu'], 1280, 720, RED, (d) => {
    d.el('blob-pill', 0, 0, 1, { fill: RED });
    d.rect(640, 0, 640, 720, BLUE);
    d.photo(90, 90, 460, 460, { shape: 'ellipse', tint: '#FFC3B1' });
    d.photo(730, 90, 460, 460, { shape: 'ellipse', tint: '#B9C8FF' });
    d.el('badge-burst', 510, 190, 260, { fill: SUN });
    d.text(540, 262, 200, 'VS', { f: 'Archivo', s: 108, w: 900, a: 'center', lh: 1.05 });
    d.text(40, 580, 560, ['Paper', 'Kertas'], { f: 'Archivo', s: 96, w: 900, c: '#FFFFFF', a: 'center' });
    d.text(680, 580, 560, ['Screen', 'Layar'], { f: 'Archivo', s: 96, w: 900, c: '#FFFFFF', a: 'center' });
  }),
];
