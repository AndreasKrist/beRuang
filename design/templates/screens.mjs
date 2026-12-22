import { make } from './kit.mjs';
const INK = '#16161A', CREAM = '#FAF7F0', BLUE = '#2653F5', RED = '#FF5626', SUN = "#FFC928", MINT = "#14B87A";
const button = (d, words, { fill = INK, c = '#FFFFFF', s = 18, pad = [16, 28, 16, 28], r = 14, icon, ...more } = {}) =>
  d.flow(more.x ?? 0, more.y ?? 0, more.w ?? null, null, { dir: 'row', gap: 10, pad, align: 'center', justify: 'center', fill, r, name: 'Button', stroke: more.stroke }, () => { d.text(0, 0, null, words, { s, w: 700, c }); if (icon) d.icon(icon, 0, 0, s + 2, c); });

export default [
  make('slide-title', 'presentation', ['Opening slide', 'Slide pembuka'], 1920, 1080, CREAM, (d) => {
    d.rect(1240, 0, 680, 1080, BLUE); d.el('blob-petals', 1330, 290, 500, { fill: SUN });
    d.text(110, 300, 1060, ['A calmer way\nto plan', 'Merencana\nlebih tenang'], { f: 'Bricolage Grotesque', s: 156, w: 800, lh: 0.95, ls: -6 });
    d.text(114, 660, 900, ['What we learned from forty kitchens', 'Yang kami pelajari dari empat puluh dapur'], { s: 44, c: '#56534C' });
    d.text(114, 960, 900, ['Team meeting, March', 'Rapat tim, Maret'], { s: 28, w: 600 });
  }),
  make('slide-agenda', 'presentation', ['Agenda', 'Agenda'], 1920, 1080, INK, (d) => {
    d.text(110, 90, 1500, ['Today', 'Hari ini'], { f: 'Syne', s: 170, w: 800, c: SUN, ls: -5, lh: 1 });
    [[['Where we are', 'Posisi kita'], ['ten minutes', 'sepuluh menit']], [['What people told us', 'Kata para pengguna'], ['twenty minutes', 'dua puluh menit']], [['Three ideas', 'Tiga gagasan'], ['half an hour', 'setengah jam']], [['Who does what', 'Pembagian tugas'], ['ten minutes', 'sepuluh menit']]].forEach(([a, b], i) => {
      const y = 380 + i * 150; d.line(110, y, 1810, y, '#4A4850', 2);
      d.text(110, y + 36, 1000, a, { f: 'Syne', s: 60, w: 700, c: '#FFFFFF' }); d.text(1310, y + 48, 500, b, { s: 36, c: '#A9A49A', a: 'right' });
    });
  }),
  make('slide-numbers', 'presentation', ['Three numbers', 'Tiga angka'], 1920, 1080, '#E8F4EC', (d) => {
    d.text(110, 90, 1500, ['It worked better than we hoped', 'Hasilnya lebih baik dari harapan'], { f: 'Fraunces', s: 92, w: 600, c: '#0F3D2A', ls: -2 });
    [['3×', ['more repeat visits', 'kunjungan ulang'], MINT, '#FFFFFF'], ['41%', ['less food thrown away', 'lebih sedikit makanan terbuang'], '#0F3D2A', '#FFFFFF'], ['9/10', ['would tell a friend', 'mau mengajak teman'], SUN, INK]].forEach(([n, t, bg, c], i) => {
      d.frame(110 + i * 580, 340, 540, 560, bg, { r: 48 }, () => { d.text(48, 150, 460, n, { f: 'Bricolage Grotesque', s: 200, w: 800, c, ls: -8, lh: 1 }); d.text(48, 390, 440, t, { s: 42, w: 600, c, lh: 1.2 }); });
    });
    d.text(110, 960, 1500, ['Pilot in six cafés, January to March', 'Uji coba di enam kafe, Januari sampai Maret'], { s: 30, c: '#3D6351' });
  }),
  make('slide-team', 'presentation', ['Meet the team', 'Kenalan dengan tim'], 1920, 1080, '#FFFFFF', (d) => {
    d.text(110, 100, 1700, ['The people behind it', 'Orang-orang di baliknya'], { f: 'Bricolage Grotesque', s: 104, w: 800, ls: -3 });
    [['Rani', ['Research', 'Riset'], '#FFD9CC'], ['Yoga', ['Design', 'Desain'], '#D5DEFF'], ['Tomi', ['Engineering', 'Teknik'], '#FFF0C2'], ['Lia', ['Support', 'Dukungan'], '#CFF3E3']].forEach(([n, r, tint], i) => { const x = 110 + i * 430; d.photo(x, 340, 390, 470, { r: 36, tint }); d.text(x, 840, 390, n, { f: 'Bricolage Grotesque', s: 52, w: 800 }); d.text(x, 906, 390, r, { s: 34, c: '#56534C' }); });
  }),

  make('app-onboarding', 'app-screen', ['App welcome', 'Sambutan aplikasi'], 390, 844, '#BFD0FF', (d) => {
    d.el('blob-half', -5, 250, 400, { fill: RED }); d.el('sticker-smile', 125, 190, 140);
    d.rect(0, 450, 390, 394, '#FFFFFF', { r: [36, 36, 0, 0] });
    d.text(32, 490, 326, ['Dinner, sorted', 'Masak apa ya?'], { f: 'Bricolage Grotesque', s: 40, w: 800, ls: -1, a: 'center' });
    d.text(40, 552, 310, ['Tell us what’s in your fridge. We’ll find something good to cook.', 'Sebutkan isi kulkasmu. Kami carikan masakan yang enak.'], { s: 17, c: '#56534C', a: 'center', lh: 1.5 });
    button(d, ['Get started', 'Mulai'], { x: 32, y: 680, w: 326, r: 28, s: 18 });
    d.text(32, 762, 326, ['I already have an account', 'Aku sudah punya akun'], { s: 16, w: 600, a: 'center' });
  }),
  make('app-home', 'app-screen', ['Finance home', 'Beranda keuangan'], 390, 844, '#F3F1EC', (d) => {
    d.photo(24, 56, 44, 44, { shape: 'ellipse', tint: '#D5DEFF' });
    d.text(80, 58, 220, ['Good morning,\nSinta', 'Selamat pagi,\nSinta'], { s: 16, w: 600, lh: 1.3 }); d.icon('bell', 338, 66, 26, INK);
    d.frame(24, 126, 342, 180, INK, { r: 28 }, () => { d.oval(210, -60, 220, 220, BLUE); d.text(24, 28, 200, ['Balance', 'Saldo'], { s: 15, c: '#D5CEBE' }); d.text(24, 52, 300, 'Rp 4.820.000', { f: 'Bricolage Grotesque', s: 36, w: 800, c: '#FFFFFF' }); d.text(24, 134, 200, '•••• 2048', { s: 15, c: '#D5CEBE' }); });
    d.flow(24, 330, 342, null, { dir: 'row', justify: 'between' }, () => [['send', ['Send', 'Kirim']], ['download', ['Request', 'Minta']], ['receipt', ['Bills', 'Tagihan']], ['piggy-bank', ['Save', 'Tabung']]].forEach(([icon, w]) => d.flow(0, 0, null, null, { gap: 8, align: 'center' }, () => { d.frame(0, 0, 60, 60, '#FFFFFF', { r: 20 }, () => d.icon(icon, 18, 18, 24, BLUE)); d.text(0, 0, null, w, { s: 13, w: 600 }); })));
    d.text(24, 448, 300, ['This week', 'Minggu ini'], { f: 'Bricolage Grotesque', s: 22, w: 700 });
    d.flow(24, 488, 342, null, { gap: 10 }, () => [['coffee', ['Morning coffee', 'Kopi pagi'], '−24.000', '#FFE5DC'], ['bus', ['Bus card', 'Kartu bus'], '−50.000', '#D5DEFF'], ['briefcase', ['Freelance work', 'Kerja lepas'], '+850.000', '#CFF3E3'], ['shopping-basket', ['Groceries', 'Belanja dapur'], '−186.000', '#FFF0C2']].forEach(([icon, n, p, bg]) => d.flow(0, 0, 342, 64, { dir: 'row', gap: 14, pad: [0, 16, 0, 10], align: 'center', fill: '#FFFFFF', r: 20 }, () => { d.frame(0, 0, 44, 44, bg, { r: 14 }, () => d.icon(icon, 11, 11, 22, INK)); d.text(0, 0, 150, n, { s: 16, w: 600, grow: true }); d.text(0, 0, null, p, { s: 16, w: 700, c: p[0] === '+' ? '#086140' : INK }); })));
  }),
  make('app-detail', 'app-screen', ['Recipe page', 'Halaman resep'], 390, 844, '#FFFFFF', (d) => {
    d.photo(0, 0, 390, 370, { tint: '#F4C9A8' });
    d.frame(20, 52, 44, 44, '#FFFFFF', { r: 22 }, () => d.icon('arrow-left', 11, 11, 22, INK)); d.frame(326, 52, 44, 44, '#FFFFFF', { r: 22 }, () => d.icon('heart', 11, 11, 22, RED));
    d.rect(0, 340, 390, 504, '#FFFFFF', { r: [32, 32, 0, 0] });
    d.text(24, 368, 342, ['Coconut curry noodles', 'Mi kari santan'], { f: 'Fraunces', s: 34, w: 600, lh: 1.08 });
    d.flow(24, 460, 342, null, { dir: 'row', gap: 10 }, () => [['clock', ['25 min', '25 mnt']], ['users', ['2 people', '2 orang']], ['flame', ['mild', 'tidak pedas']]].forEach(([icon, w]) => d.flow(0, 0, null, null, { dir: 'row', gap: 6, pad: [8, 12, 8, 10], align: 'center', fill: '#F3F1EC', r: 16 }, () => { d.icon(icon, 0, 0, 16, INK); d.text(0, 0, null, w, { s: 14, w: 600 }); })));
    d.text(24, 522, 342, ['You need', 'Bahannya'], { s: 18, w: 700 });
    d.flow(24, 556, 342, null, { gap: 12 }, () => [['Rice noodles, 200 g', 'Mi beras, 200 g'], ['Coconut milk, 1 can', 'Santan, 1 kaleng'], ['Curry paste, 2 spoons', 'Bumbu kari, 2 sendok'], ['Lime and basil', 'Jeruk nipis dan kemangi']].forEach((w) => d.flow(0, 0, null, null, { dir: 'row', gap: 12, align: 'center' }, () => { d.oval(0, 0, 10, 10, RED); d.text(0, 0, null, w, { s: 16 }); })));
    button(d, ['Start cooking', 'Mulai masak'], { x: 24, y: 756, w: 342, fill: RED, r: 28 });
  }),

  make('hero-saas', 'landing', ['Software hero', 'Hero aplikasi'], 1440, 900, '#EEF1FF', (d) => {
    d.text(72, 40, 200, 'Tenang', { f: 'Bricolage Grotesque', s: 28, w: 800 });
    d.flow(900, 32, 468, null, { dir: 'row', gap: 32, justify: 'end', align: 'center' }, () => { [['Features', 'Fitur'], ['Pricing', 'Harga'], ['Help', 'Bantuan']].forEach((w) => d.text(0, 0, null, w, { s: 17, w: 600 })); button(d, ['Try it', 'Coba'], { s: 16, pad: [11, 20, 11, 20] }); });
    d.text(72, 220, 620, ['Your team’s work, in one quiet place', 'Pekerjaan tim di satu tempat yang tenang'], { f: 'Bricolage Grotesque', s: 82, w: 800, lh: 0.98, ls: -3 });
    d.text(72, 520, 520, ['Notes, tasks and files that find each other. No more digging through chats.', 'Catatan, tugas, dan file yang saling terhubung. Tidak perlu lagi menggali obrolan.'], { s: 22, c: '#56534C', lh: 1.5 });
    d.flow(72, 640, null, null, { dir: 'row', gap: 16, align: 'center' }, () => { button(d, ['Start for free', 'Mulai gratis'], { fill: BLUE, s: 20 }); button(d, ['See how it works', 'Lihat caranya'], { fill: '#FFFFFF', c: INK, s: 20 }); });
    d.frame(760, 170, 800, 600, '#FFFFFF', { r: 24, shadow: [30, 80, 0.18, '#1334B5'] }, () => {
      d.rect(0, 0, 180, 600, '#F6F7FD'); [0, 1, 2, 3, 4].forEach((i) => d.rect(24, 36 + i * 44, [110, 90, 124, 80, 100][i], 14, i === 1 ? BLUE : '#D9DDF0', { r: 7 }));
      d.text(216, 34, 400, ['This week', 'Minggu ini'], { f: 'Bricolage Grotesque', s: 30, w: 700 });
      [['#FFE5DC', ['Sketch the poster', 'Sketsa poster']], ['#DAF8EB', ['Call the printer', 'Telepon percetakan']], ['#FFF4CC', ['Pick a date', 'Pilih tanggal']], ['#E3EAFF', ['Send invitations', 'Kirim undangan']]].forEach(([bg, w], i) => d.flow(216 + (i % 2) * 226, 100 + Math.floor(i / 2) * 180, 210, 160, { pad: 20, justify: 'between', fill: bg, r: 20 }, () => { d.icon(['pencil', 'phone', 'calendar', 'send'][i], 0, 0, 28, INK); d.text(0, 0, 170, w, { s: 20, w: 700, lh: 1.2 }); }));
    });
  }),
  make('hero-shop', 'landing', ['Shop hero', 'Hero toko'], 1440, 900, '#F6E3D3', (d) => {
    d.rect(720, 0, 720, 900, '#C9643B'); d.photo(800, 110, 560, 680, { r: [280, 280, 0, 0], tint: '#E9A47F' });
    d.text(72, 40, 300, 'Tanah', { f: 'Playfair Display', s: 34, w: 800, c: '#5B2413' });
    d.text(72, 230, 600, ['Clay that\nfeels like\nhome', 'Tanah liat,\nrasa\nrumah'], { f: 'Playfair Display', s: 104, w: 700, c: '#5B2413', lh: 0.98, ls: -2 });
    d.text(72, 570, 480, ['Bowls, mugs and plates, thrown by hand in Plered.', 'Mangkuk, cangkir, dan piring, dibentuk tangan di Plered.'], { f: 'Lora', s: 24, c: '#5B2413', lh: 1.5 });
    button(d, ['Shop the collection', 'Lihat koleksi'], { x: 72, y: 690, fill: '#5B2413', c: '#F6E3D3', s: 20, r: 32 });
    d.el('badge-scallop', 640, 620, 170, { fill: SUN }); d.text(650, 676, 150, ['free\nshipping', 'gratis\nongkir'], { f: 'Caveat', s: 32, w: 700, a: 'center', lh: 1 });
  }),
  make('hero-portfolio', 'landing', ['Portfolio hero', 'Hero portofolio'], 1440, 900, INK, (d) => {
    d.text(64, 44, 400, 'Gilang Ramadhan', { f: 'Space Grotesk', s: 20, w: 600, c: CREAM }); d.text(976, 44, 400, ['work   about   say hello', 'karya   tentang   sapa'], { f: 'Space Grotesk', s: 20, c: CREAM, a: 'right' });
    d.text(60, 220, 1330, ['Photographs of\npeople at work', 'Potret orang\nyang bekerja'], { f: 'Syne', s: 98, w: 800, c: CREAM, lh: 1.04, ls: -4 });
    [[64, 520, 300, '#3A3942'], [388, 520, 420, '#4A4852'], [832, 520, 240, '#3A3942'], [1096, 520, 280, '#4A4852']].forEach(([x, y, w, tint]) => d.photo(x, y, w, 316, { r: 18, tint }));
    d.el('sticker-sparkle', 1250, 130, 110, { fill: SUN });
  }),
];
