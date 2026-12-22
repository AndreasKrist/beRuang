import { grad, make } from './kit.mjs';
const INK = '#16161A', CREAM = '#FAF7F0', BLUE = '#2653F5', RED = '#FF5626', SUN = '#FFC928', MINT = '#14B87A', PINK = '#EC3D96';

export default [
  make('poster-music', 'poster', ['Night concert', 'Konser malam'], 1123, 1587, '#140A2E', (d) => {
    for (let i = 0; i < 9; i++) d.oval(561 - 90 - i * 62, 640 - 90 - i * 62, 180 + i * 124, 180 + i * 124, null, { stroke: ['#FF5626', '#FF7A3C', '#FFA544', '#FFC928', '#EC3D96', '#C93BC2', '#8D45E8', '#5B4DF5', '#2653F5'][i], sw: 16 });
    d.oval(461, 540, 200, 200, SUN);
    d.tex('texture-film-grain', 0, 0, 1123, 1587, { blend: 'overlay', o: 0.35 });
    d.text(60, 60, 1003, ['Night waves', 'Ombak malam'], { f: 'Syne', s: 146, w: 800, c: CREAM, lh: 0.95, ls: -5 });
    d.text(64, 1230, 700, 'Senja Trio\nMara Loka\nDJ Pelan', { f: 'Syne', s: 78, w: 700, c: CREAM, lh: 1.05 });
    d.text(700, 1250, 360, ['21 June\n8 PM\nRiver Hall', '21 Juni\n20.00\nAula Sungai'], { f: 'Space Grotesk', s: 44, w: 500, c: SUN, a: 'right', lh: 1.3 });
    d.line(64, 1505, 1059, 1505, CREAM, 2);
    d.text(64, 1520, 995, ['tickets at the door · bring a friend', 'tiket di pintu masuk · ajak temanmu'], { f: 'Space Grotesk', s: 26, c: CREAM });
  }),
  make('poster-shapes', 'poster', ['Shape exhibition', 'Pameran bentuk'], 1123, 1587, '#F2E9D8', (d) => {
    const S = 281;
    const cells = [['blob-quarter', BLUE, INK], ['sticker-sun', null, SUN], ['blob-half', RED, '#F2E9D8'], ['blob-petals', PINK, '#FFD9EA'], ['blob-half', INK, SUN], ['blob-quarter', '#F2E9D8', MINT], ['blob-petals', SUN, BLUE], ['blob-arch', RED, '#F2E9D8'], ['blob-petals', '#F2E9D8', RED], ['blob-half', BLUE, '#BFD0FF'], ['blob-quarter', SUN, PINK], ['blob-arch', '#F2E9D8', INK]];
    cells.forEach(([el, fill, bg], i) => { const x = (i % 4) * S; const y = Math.floor(i / 4) * S; d.rect(x, y, S, S, bg); if (el === 'sticker-sun') d.oval(x + 40, y + 40, 201, 201, RED); else d.el(el, x, y, S, { fill }); });
    d.text(56, 890, 1010, ['Shapes\nof home', 'Bentuk\nrumah'], { f: 'Bricolage Grotesque', s: 232, w: 800, lh: 0.88, ls: -10 });
    d.line(56, 1350, 1067, 1350, INK, 4);
    d.text(56, 1380, 500, ['An exhibition of\npaper and colour', 'Pameran kertas\ndan warna'], { s: 36, w: 500, lh: 1.3 });
    d.text(620, 1380, 447, ['3 – 18 August\nGallery Selatan', '3 – 18 Agustus\nGaleri Selatan'], { s: 36, w: 700, a: 'right', lh: 1.3 });
  }),
  make('poster-film', 'poster', ['Film week', 'Pekan film'], 1123, 1587, '#D9361E', (d) => {
    d.tex('texture-folded-paper', 0, 0, 1123, 1587, { o: 0.75 });
    d.photo(120, 360, 883, 700, { tint: '#8E1F0F' });
    d.rect(120, 360, 883, 700, grad(180, '#D9361E00', '#D9361ECC'));
    d.text(40, 110, 1043, ['FILM WEEK', 'PEKAN FILM'], { f: 'Archivo', s: 148, w: 900, c: '#FFE9C9', a: 'center', lh: 1, ls: -7 });
    d.text(120, 290, 883, ['short films, long nights', 'film pendek, malam panjang'], { f: 'EB Garamond', s: 48, it: true, c: '#FFE9C9', a: 'center' });
    [['Mon', 'Sen'], ['Tue', 'Sel'], ['Wed', 'Rab'], ['Thu', 'Kam'], ['Fri', 'Jum']].forEach((day, i) => {
      d.rect(120 + i * 181, 1120, 159, 200, '#FFE9C9', { r: 6 });
      d.text(120 + i * 181, 1136, 159, day, { f: 'Archivo', s: 34, w: 700, c: '#D9361E', a: 'center' });
      d.text(120 + i * 181, 1178, 159, String(12 + i), { f: 'Archivo', s: 104, w: 900, c: INK, a: 'center', lh: 1.1 });
    });
    d.text(120, 1390, 883, ['Free entry. Doors open at seven.\nCampus courtyard, bring a cushion.', 'Gratis. Pintu dibuka pukul tujuh.\nHalaman kampus, bawa bantal duduk.'], { f: 'EB Garamond', s: 42, c: '#FFE9C9', a: 'center', lh: 1.3 });
  }),

  make('flyer-class', 'flyer', ['Yoga class', 'Kelas yoga'], 559, 794, '#DCE8DE', (d) => {
    d.oval(130, 210, 420, 420, '#F4B183');
    d.photo(170, 250, 300, 380, { r: [150, 150, 0, 0], tint: '#B7CDBB' });
    d.el('sticker-leaf', 20, 440, 170, { fills: ['#4E7D5B', '#355A41'] });
    d.text(36, 36, 490, ['Morning yoga', 'Yoga pagi'], { f: 'Fraunces', s: 74, w: 600, c: '#24432F', lh: 0.98, ls: -2 });
    d.text(36, 128, 420, ['Gentle classes for every body', 'Kelas ringan untuk semua tubuh'], { s: 21, w: 500, c: '#24432F' });
    d.rect(0, 650, 559, 144, '#24432F');
    d.text(36, 674, 300, ['Tue & Thu, 6:30\nRiverside pavilion', 'Selasa & Kamis, 06.30\nPaviliun tepi sungai'], { s: 21, w: 600, c: '#FFFFFF', lh: 1.45 });
    d.flow(360, 684, 164, 74, { dir: 'row', justify: 'center', align: 'center', fill: '#F4B183', r: 37 }, () => d.text(0, 0, null, ['First one free', 'Sesi 1 gratis'], { s: 19, w: 700, c: '#24432F' }));
  }),
  make('flyer-bazaar', 'flyer', ['Neighbourhood bazaar', 'Bazar kampung'], 559, 794, SUN, (d) => {
    const flags = ['#FF5626', '#2653F5', '#14B87A', '#EC3D96', '#FFFFFF'];
    d.line(0, 34, 559, 34, INK, 3);
    for (let i = 0; i < 9; i++) d.star(4 + i * 62, 24, 56, flags[i % 5], { sides: 3, ratio: 1, rot: 180 });
    d.text(30, 118, 500, ['Big little\nbazaar', 'Bazar\nkampung'], { f: 'Bricolage Grotesque', s: 92, w: 800, lh: 0.9, ls: -3 });
    d.photo(30, 310, 240, 240, { r: 20, tint: '#F2B200' }); d.photo(289, 310, 240, 240, { r: 20, tint: '#F2B200' });
    d.flow(30, 570, 499, null, { gap: 10 }, () => {
      [['utensils', ['Snacks and warm drinks', 'Jajanan dan minuman hangat']], ['shirt', ['Clothes with a second life', 'Baju bekas layak pakai']], ['guitar', ['Live music all afternoon', 'Musik langsung sepanjang sore']]].forEach(([icon, words]) => d.flow(0, 0, null, null, { dir: 'row', gap: 12, align: 'center' }, () => { d.icon(icon, 0, 0, 26, INK); d.text(0, 0, null, words, { s: 22, w: 600 }); }));
    });
    d.text(30, 712, 500, ['Sunday, 10 – 4 · by the big tree', 'Minggu, 10.00 – 16.00 · dekat pohon besar'], { f: 'Caveat', s: 32, w: 700, c: '#B3260A' });
  }),
  make('flyer-kids', 'flyer', ['Kids art workshop', 'Lokakarya seni anak'], 559, 794, '#FFFFFF', (d) => {
    d.el('blob-2', -150, -180, 390, { fill: BLUE }); d.el('blob-4', 330, 560, 400, { fill: PINK }); d.el('sticker-smile', 400, 40, 120); d.el('sticker-flower', 36, 600, 150, { fills: [SUN, RED] });
    d.text(50, 200, 460, ['Paint,\nglue &\ngiggle', 'Cat, lem\n& tawa'], { f: 'Bricolage Grotesque', s: 112, w: 800, lh: 0.88, ls: -4 });
    d.text(52, 510, 380, ['Art workshop for ages 5 to 10. All materials included.', 'Lokakarya seni untuk usia 5 sampai 10 tahun. Semua bahan disediakan.'], { s: 23, w: 500, lh: 1.4 });
    d.flow(210, 660, null, null, { pad: [14, 24, 14, 24], fill: INK, r: 14 }, () => d.text(0, 0, null, ['Saturday 9 AM', 'Sabtu 09.00'], { s: 26, w: 700, c: SUN }));
  }),

  make('cv-clean', 'cv', ['Clean CV', 'CV rapi'], 794, 1123, '#FFFFFF', (d) => {
    d.text(56, 52, 520, 'Ayu Pratama', { f: 'Fraunces', s: 54, w: 600, ls: -1 });
    d.text(56, 122, 520, ['Product designer', 'Desainer produk'], { s: 21, c: BLUE, w: 600 });
    d.text(560, 62, 178, 'ayu@email.com\n0812 0000 0000\nBandung', { s: 13.5, a: 'right', c: '#56534C', lh: 1.6 });
    d.line(56, 172, 738, 172, INK, 1.5);
    const block = (y, title, body) => { d.text(56, y, 150, title, { s: 14, w: 700, c: BLUE }); body(y); };
    block(196, ['About', 'Tentang'], (y) => d.text(220, y, 518, ['I design calm, useful tools. Six years of turning messy problems into screens people enjoy.', 'Saya merancang alat yang tenang dan berguna. Enam tahun mengubah masalah rumit jadi layar yang nyaman dipakai.'], { s: 15, lh: 1.55 }));
    const job = (y, role, place, text) => { d.text(220, y, 380, role, { s: 16, w: 700 }); d.text(600, y + 1, 138, place[1], { s: 13, c: '#56534C', a: 'right' }); d.text(220, y + 24, 518, place[0], { s: 14, c: '#56534C' }); d.text(220, y + 48, 518, text, { s: 14, lh: 1.55 }); };
    block(300, ['Experience', 'Pengalaman'], (y) => {
      job(y, ['Senior designer', 'Desainer senior'], ['Studio Lorong', ['2022 – now', '2022 – kini']], ['Led the redesign of a booking app used by 200 clinics.', 'Memimpin rancang ulang aplikasi janji temu untuk 200 klinik.']);
      job(y + 118, ['Product designer', 'Desainer produk'], ['Kopi Digital', '2019 – 2022'], ['Built the first design system and trained three juniors.', 'Membuat sistem desain pertama dan melatih tiga desainer muda.']);
      job(y + 236, ['Design intern', 'Magang desain'], ['Rumah Grafis', '2018'], ['Made icons, posters and a lot of coffee.', 'Membuat ikon, poster, dan banyak kopi.']);
    });
    block(672, ['Education', 'Pendidikan'], (y) => job(y, ['Visual communication design', 'Desain komunikasi visual'], [['State University', 'Universitas Negeri'], '2014 – 2018'], ['Final project on signs for public transport.', 'Tugas akhir tentang penunjuk arah angkutan umum.']));
    block(806, ['Skills', 'Keahlian'], () => d.flow(220, 804, 518, null, { dir: 'row', gap: 8, wrap: true }, () => [['Interface design', 'Desain antarmuka'], ['Prototyping', 'Purwarupa'], ['User research', 'Riset pengguna'], ['Design systems', 'Sistem desain'], ['Illustration', 'Ilustrasi'], 'HTML & CSS'].forEach((s) => d.flow(0, 0, null, null, { pad: [6, 12, 6, 12], fill: '#E3EAFF', r: 14 }, () => d.text(0, 0, null, s, { s: 13.5, w: 600, c: '#1334B5' })))));
    block(920, ['Languages', 'Bahasa'], (y) => d.text(220, y, 518, ['Indonesian (native), English (fluent), Sundanese', 'Indonesia (ibu), Inggris (lancar), Sunda'], { s: 15 }));
  }),
  make('cv-side', 'cv', ['CV with photo', 'CV dengan foto'], 794, 1123, '#FAF7F0', (d) => {
    d.rect(0, 0, 270, 1123, '#1F3A33');
    d.photo(45, 50, 180, 180, { shape: 'ellipse', tint: '#5E8276' });
    const side = (y, title, text) => { d.text(36, y, 198, title, { f: 'Archivo', s: 15, w: 700, c: SUN }); d.text(36, y + 28, 198, text, { s: 14, c: '#E7EFEA', lh: 1.65 }); };
    side(270, ['Contact', 'Kontak'], 'raka@email.com\n0813 0000 0000\nraka.id');
    side(400, ['Skills', 'Keahlian'], ['Accounting\nTax reports\nSpreadsheets\nTeam planning', 'Akuntansi\nLaporan pajak\nSpreadsheet\nPerencanaan tim']);
    side(556, ['Languages', 'Bahasa'], ['Indonesian\nEnglish', 'Indonesia\nInggris']);
    side(664, ['Interests', 'Minat'], ['Cycling\nGamelan\nCooking', 'Bersepeda\nGamelan\nMemasak']);
    d.text(310, 50, 440, 'Raka Wijaya', { f: 'Archivo', s: 54, w: 800, c: '#1F3A33', ls: -2 });
    d.text(310, 118, 440, ['Finance manager', 'Manajer keuangan'], { s: 21, w: 500 });
    d.text(310, 170, 440, ['Careful with numbers, clear with people. I help small companies see where their money goes.', 'Teliti dengan angka, jelas dengan orang. Saya membantu usaha kecil memahami arus uangnya.'], { s: 15, lh: 1.6 });
    const head = (y, t) => { d.text(310, y, 440, t, { f: 'Archivo', s: 19, w: 800, c: '#1F3A33' }); d.line(310, y + 30, 750, y + 30, '#1F3A33', 1.5); };
    const row = (y, years, role, text) => { d.text(310, y, 100, years, { s: 13, w: 600, c: '#56534C' }); d.text(420, y - 2, 330, role, { s: 15.5, w: 700 }); d.text(420, y + 22, 330, text, { s: 14, lh: 1.5 }); };
    head(290, ['Work', 'Pekerjaan']);
    row(340, ['2021 – now', '2021 – kini'], ['Finance manager, Toko Rimba', 'Manajer keuangan, Toko Rimba'], ['Cut closing time from ten days to three.', 'Memangkas waktu tutup buku dari sepuluh hari jadi tiga.']);
    row(430, '2017 – 2021', ['Accountant, Andalan Group', 'Akuntan, Andalan Group'], ['Prepared reports for four branches.', 'Menyiapkan laporan untuk empat cabang.']);
    row(520, '2015 – 2017', ['Junior auditor, KAP Sentosa', 'Auditor junior, KAP Sentosa'], ['Checked books for shops and schools.', 'Memeriksa pembukuan toko dan sekolah.']);
    head(630, ['Education', 'Pendidikan']);
    row(680, '2011 – 2015', ['Accounting, State University', 'Akuntansi, Universitas Negeri'], ['Graduated with honours.', 'Lulus dengan pujian.']);
    head(780, ['Certificates', 'Sertifikat']);
    row(830, '2020', ['Tax consultant, level B', 'Konsultan pajak, tingkat B'], ['Renewed in 2024.', 'Diperbarui tahun 2024.']);
  }),
  make('cv-bold', 'cv', ['Bold CV', 'CV berani'], 794, 1123, '#FFFFFF', (d) => {
    d.rect(0, 0, 794, 300, RED); d.el('blob-petals', 560, 40, 200, { fill: SUN });
    d.text(48, 44, 520, 'Nadia\nHalim', { f: 'Syne', s: 98, w: 800, c: '#FFFFFF', lh: 0.95, ls: -3 });
    d.text(50, 244, 520, ['Illustrator and animator', 'Ilustrator dan animator'], { f: 'Space Grotesk', s: 22, w: 600, c: '#FFFFFF' });
    const col = (x, w, y, title, items) => { d.text(x, y, w, title, { f: 'Syne', s: 24, w: 700 }); items.forEach(([a, b], i) => { d.text(x, y + 46 + i * 84, w, a, { f: 'Space Grotesk', s: 16, w: 700 }); d.text(x, y + 68 + i * 84, w, b, { f: 'Space Grotesk', s: 14.5, c: '#56534C', lh: 1.45 }); }); };
    col(48, 420, 340, ['Selected work', 'Karya pilihan'], [[['Picture book “Rainy Ferry”', 'Buku gambar “Feri Hujan”'], ['32 pages, printed in three languages', '32 halaman, terbit dalam tiga bahasa']], [['Title sequence, Film Week', 'Pembuka acara, Pekan Film'], ['Hand-drawn, 40 seconds', 'Digambar tangan, 40 detik']], [['Mural, Pasar Baru station', 'Mural, stasiun Pasar Baru'], ['Twelve metres, with students', 'Dua belas meter, bersama pelajar']]]);
    col(520, 226, 340, ['Clients', 'Klien'], [[['Magazines', 'Majalah'], 'Lontar, Pagi, Sela'], [['Museums', 'Museum'], ['National, Textile', 'Nasional, Tekstil']], [['Brands', 'Merek'], ['Tea, shoes, a bank', 'Teh, sepatu, sebuah bank']]]);
    d.line(48, 680, 746, 680, INK, 2);
    [0, 1, 2].forEach((i) => d.photo(48 + i * 238, 710, 222, 222, { r: 16, tint: ['#FFD9CC', '#FFF0C2', '#D5DEFF'][i] }));
    d.text(48, 970, 698, ['nadia@email.com   ·   @nadia.draws   ·   Yogyakarta', 'nadia@email.com   ·   @nadia.gambar   ·   Yogyakarta'], { f: 'Space Grotesk', s: 17, w: 600 });
    d.text(48, 1010, 698, ['Open for commissions from January.', 'Menerima pesanan mulai Januari.'], { f: 'Caveat', s: 34, w: 700, c: RED });
  }),

  make('card-minimal', 'business-card', ['Minimal card', 'Kartu nama minimalis'], 340, 208, '#FAF7F0', (d) => {
    d.el('sticker-sparkle', 24, 22, 34, { fill: BLUE });
    d.text(24, 104, 290, 'Dewi Anggraini', { f: 'Fraunces', s: 23, w: 600 });
    d.text(24, 134, 290, ['Architect', 'Arsitek'], { s: 12, c: BLUE, w: 600 });
    d.text(24, 160, 290, 'dewi@email.com  ·  0812 0000 0000', { s: 10.5, c: '#56534C' });
  }),
  make('card-bold', 'business-card', ['Colour block card', 'Kartu nama warna'], 340, 208, INK, (d) => {
    d.el('blob-quarter', 0, 0, 104, { fill: RED }); d.el('blob-half', 122, -34, 120, { fill: SUN }); d.oval(262, 14, 64, 64, MINT);
    d.text(20, 122, 300, 'Bima Santoso', { f: 'Syne', s: 24, w: 800, c: '#FFFFFF' });
    d.text(20, 154, 300, ['Creative director, Studio Karsa', 'Direktur kreatif, Studio Karsa'], { f: 'Space Grotesk', s: 11.5, c: '#D5CEBE' });
    d.text(20, 176, 300, 'studiokarsa.id', { f: 'Space Grotesk', s: 11.5, w: 600, c: SUN });
  }),
  make('card-photo', 'business-card', ['Photo card', 'Kartu nama foto'], 340, 208, '#FFFFFF', (d) => {
    d.photo(0, 0, 132, 208, { tint: '#E5D3C6' });
    d.text(154, 40, 170, 'Sari Bakery', { f: 'Playfair Display', s: 25, w: 700, c: '#6B2D1A' });
    d.text(154, 76, 170, ['bread, cakes, warm smiles', 'roti, kue, senyum hangat'], { f: 'Caveat', s: 18, w: 600, c: '#B5673F' });
    d.line(154, 112, 194, 112, '#B5673F', 1.5);
    d.text(154, 124, 170, 'Jl. Kenanga 12\n0813 0000 0000\n@saribakery', { s: 10.5, lh: 1.6, c: '#6B2D1A' });
  }),

  make('invite-wedding', 'invitation', ['Wedding invitation', 'Undangan pernikahan'], 480, 672, '#F7F1E6', (d) => {
    d.tex('texture-paper', 0, 0, 480, 672);
    d.rect(22, 22, 436, 628, null, { stroke: '#8A6F3C', sw: 1.2 }); d.rect(29, 29, 422, 614, null, { stroke: '#8A6F3C', sw: 0.6 });
    [[-10, -14, 0], [360, -14, 90], [360, 546, 180], [-10, 546, 270]].forEach(([x, y, rot]) => d.el('sticker-leaf', x, y, 130, { fills: ['#A9B79A', '#7D8F6B'], rot }));
    d.text(60, 130, 360, ['together with their families', 'bersama keluarga besar'], { f: 'Cormorant', s: 21, it: true, a: 'center', c: '#4B4636' });
    d.text(30, 178, 420, 'Laras', { f: 'Great Vibes', s: 88, a: 'center', c: '#6B5427', lh: 1, tags: { ss01: 1 } });
    d.text(60, 274, 360, ['and', 'dan'], { f: 'Cormorant', s: 24, it: true, a: 'center', c: '#4B4636' });
    d.text(30, 308, 420, 'Bagas', { f: 'Great Vibes', s: 88, a: 'center', c: '#6B5427', lh: 1 });
    d.el('divider-diamond', 140, 414, 200, { fills: ['#8A6F3C', '#8A6F3C'] });
    d.text(60, 446, 360, ['Saturday, 14 September\nat ten in the morning', 'Sabtu, 14 September\npukul sepuluh pagi'], { f: 'Cormorant', s: 25, w: 600, a: 'center', c: '#4B4636', lh: 1.25 });
    d.text(60, 528, 360, ['Pendopo Agung, Solo', 'Pendopo Agung, Solo'], { f: 'Cormorant', s: 21, a: 'center', c: '#4B4636' });
  }),
  make('invite-birthday', 'invitation', ['Birthday party', 'Pesta ulang tahun'], 480, 672, '#BFD0FF', (d) => {
    [[-20, 40, RED, 120], [370, 20, SUN, 140], [40, 520, MINT, 110], [350, 540, PINK, 130]].forEach(([x, y, c, s]) => d.el('badge-scallop', x, y, s, { fill: c }));
    d.rect(50, 110, 380, 452, '#FFFFFF', { r: 40, shadow: [10, 30, 0.12] });
    d.text(70, 140, 340, ['Come party!', 'Ayo berpesta!'], { f: 'Caveat', s: 46, w: 700, c: PINK, a: 'center' });
    d.text(70, 196, 340, ['Kinan\nis turning', 'Kinan\nberusia'], { f: 'Bricolage Grotesque', s: 52, w: 800, a: 'center', lh: 1 });
    d.text(70, 296, 340, '7', { f: 'Bricolage Grotesque', s: 160, w: 800, c: BLUE, a: 'center', lh: 1 });
    d.text(70, 466, 340, ['Sunday 3 PM, Jl. Melati 8\ncake, games, silly hats', 'Minggu 15.00, Jl. Melati 8\nkue, permainan, topi lucu'], { s: 19, w: 600, a: 'center', lh: 1.45 });
  }),
  make('invite-house', 'invitation', ['Housewarming', 'Syukuran rumah'], 480, 672, '#2F4B3C', (d) => {
    d.el('blob-arch', 60, 150, 360, { fill: '#F2E3C6' });
    d.el('blob-arch', 180, 330, 120, { fill: '#C9643B' }); d.oval(274, 392, 9, 9, SUN);
    d.rect(60, 500, 360, 10, '#C9643B');
    d.icon('sprout', 112, 444, 56, '#2F4B3C', 1.8); d.icon('lamp', 216, 216, 48, '#2F4B3C', 1.8);
    d.text(30, 42, 420, ['our new home', 'rumah baru kami'], { f: 'Style Script', s: 74, c: '#F2E3C6', a: 'center', lh: 1 });
    d.text(40, 540, 400, ['Come see it, eat well, stay late.\nFriday 7 PM, Gang Mawar 3', 'Mampir, makan enak, pulang malam.\nJumat 19.00, Gang Mawar 3'], { f: 'Lora', s: 20, c: '#F2E3C6', a: 'center', lh: 1.55 });
  }),

  make('menu-cafe', 'menu', ['Café menu', 'Menu kafe'], 794, 1123, '#F6EFE3', (d) => {
    d.photo(0, 0, 794, 300, { tint: '#D8B79A' });
    d.rect(247, 200, 300, 160, '#F6EFE3', { r: 80 });
    d.text(247, 226, 300, 'Pelan', { f: 'Style Script', s: 92, c: '#5A2F1B', a: 'center', lh: 1 });
    const list = (x, y, title, items) => { d.text(x, y, 320, title, { f: 'Fraunces', s: 32, w: 600, c: '#B5532A' }); items.forEach(([n, p], i) => { d.text(x, y + 56 + i * 44, 250, n, { f: 'Lora', s: 20 }); d.text(x + 250, y + 56 + i * 44, 70, p, { f: 'Lora', s: 20, w: 600, a: 'right' }); d.line(x, y + 90 + i * 44, x + 320, y + 90 + i * 44, '#D9C7AE', 1, { dash: 3 }); }); };
    list(56, 400, ['Coffee', 'Kopi'], [['Espresso', '18k'], [['Milk coffee', 'Kopi susu'], '24k'], ['Cappuccino', '28k'], [['Palm sugar latte', 'Latte gula aren'], '30k'], [['Cold brew', 'Seduh dingin'], '27k']]);
    list(418, 400, ['Not coffee', 'Bukan kopi'], [[['Ginger tea', 'Teh jahe'], '18k'], ['Matcha', '32k'], [['Dark chocolate', 'Cokelat pekat'], '29k'], [['Orange juice', 'Jus jeruk'], '22k'], [['Sparkling lime', 'Soda jeruk nipis'], '20k']]);
    list(56, 730, ['To eat', 'Camilan'], [[['Banana bread', 'Roti pisang'], '22k'], [['Cassava chips', 'Keripik singkong'], '15k'], [['Egg toast', 'Roti telur'], '26k'], [['Cheese cake', 'Kue keju'], '34k']]);
    d.el('blob-pebble', 440, 730, 300, { fill: '#B5532A' });
    d.text(470, 812, 240, ['pay for a\ncoffee for\na stranger', 'traktir kopi\nuntuk orang\ntak dikenal'], { f: 'Caveat', s: 41, w: 700, c: '#F6EFE3', a: 'center', lh: 1.05 });
    d.text(56, 1056, 682, ['Open every day, 7 to 9 · Jl. Cemara 5', 'Buka tiap hari, 07.00 – 21.00 · Jl. Cemara 5'], { f: 'Lora', s: 18, a: 'center', c: '#5A2F1B' });
  }),
  make('menu-warung', 'menu', ['Warung menu', 'Menu warung'], 794, 1123, '#C8261B', (d) => {
    d.tex('texture-grunge', 0, 0, 794, 1123, { blend: 'multiply', o: 0.18 });
    d.el('badge-scallop', 247, 30, 300, { fill: SUN });
    d.text(247, 104, 300, 'Warung\nBu Tini', { f: 'Bricolage Grotesque', s: 56, w: 800, a: 'center', c: '#8C150C', lh: 1 });
    d.rect(44, 360, 706, 610, '#FFF3D6', { r: 28 });
    [[['Fried rice', 'Nasi goreng'], '20.000'], [['Chicken satay', 'Sate ayam'], '25.000'], [['Beef soup', 'Soto daging'], '24.000'], [['Vegetable salad', 'Gado-gado'], '18.000'], [['Fried noodles', 'Mi goreng'], '19.000'], [['Iced sweet tea', 'Es teh manis'], '6.000'], [['Avocado juice', 'Jus alpukat'], '15.000']].forEach(([n, p], i) => {
      d.text(84, 396 + i * 78, 420, n, { f: 'Bricolage Grotesque', s: 38, w: 700, c: '#5A0E08' }); d.text(510, 396 + i * 78, 200, p, { f: 'Bricolage Grotesque', s: 38, w: 800, c: '#C8261B', a: 'right' });
      if (i < 6) d.line(84, 458 + i * 78, 710, 458 + i * 78, '#E8C98A', 2);
    });
    d.text(44, 1000, 706, ['Extra spicy? Just say so.', 'Mau pedas? Bilang saja.'], { f: 'Caveat', s: 58, w: 700, c: SUN, a: 'center' });
  }),
  make('menu-dessert', 'menu', ['Dessert list', 'Daftar hidangan manis'], 559, 794, '#FFE0F0', (d) => {
    d.el('blob-3', 300, -110, 400, { fill: PINK }); d.el('blob-5', -160, 560, 420, { fill: '#FFC2DF' });
    d.text(36, 48, 400, ['something\nsweet', 'serba\nmanis'], { f: 'Playfair Display', s: 72, it: true, w: 700, lh: 0.98, c: '#7A1247' });
    d.flow(36, 250, 487, null, { gap: 16 }, () => [[['Mango pudding', 'Puding mangga'], ['coconut milk, lime', 'santan, jeruk nipis'], '18k'], [['Pandan cake', 'Kue pandan'], ['soft, three layers', 'lembut, tiga lapis'], '22k'], [['Es campur', 'Es campur'], ['shaved ice, jackfruit', 'es serut, nangka'], '20k'], [['Cocoa tart', 'Tart cokelat'], ['sea salt, cream', 'garam laut, krim'], '28k']].forEach(([n, t, p]) => d.flow(0, 0, 487, 92, { dir: 'row', pad: [14, 20, 14, 20], align: 'center', justify: 'between', fill: '#FFFFFF', r: 22 }, () => { d.flow(0, 0, null, null, { gap: 2 }, () => { d.text(0, 0, null, n, { f: 'Playfair Display', s: 27, w: 700, c: '#7A1247' }); d.text(0, 0, null, t, { s: 16, c: '#99175A' }); }); d.text(0, 0, null, p, { f: 'Playfair Display', s: 30, w: 700, c: PINK }); })));
    d.text(200, 710, 330, ['share it, or don’t', 'dibagi boleh, tidak pun boleh'], { f: 'Caveat', s: 32, w: 700, c: '#7A1247', a: 'right' });
  }),
];
