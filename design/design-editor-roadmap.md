# beRuang Design Editor: Roadmap & Checklist

Panduan jangka panjang untuk editor desain ala Figma di dalam beRuang, dari fondasi sampai AI. Isinya sengaja general. Detail teknis diputuskan waktu fiturnya dikerjakan.

**Fokus sekarang:** dites langsung oleh designer, lalu melengkapi sisa Fase 2 dan 3.

**✅ berarti fondasinya jalan, bukan berarti sudah mentok.** Ide untuk mengembangkan fitur yang sudah ada, referensi dari Figma, dan peta kodenya ada di [design-editor-improvements.md](./design-editor-improvements.md). Rencana detail untuk Design System per-space, Developer Handoff (Inspect/Dev mode, export token, Copy for AI terstruktur), dan MCP server ada di [design-system-and-handoff.md](./design-system-and-handoff.md). Rencana paket harga, kuota Bear AI, visibilitas pemakaian, dan kontrol admin production ada di [pricing-plans-and-ai-limits.md](./pricing-plans-and-ai-limits.md).

Terakhir diupdate: 2026-12-25. **41 temuan penguji** (aplikasi 10 layar, poster, landing page) sudah dikerjakan: 1.53–1.59, 2.20–2.23, 3.40–3.42, 4.21, dan 4.22; semuanya 🧪 sampai dicoba langsung. Sebelumnya: Tahap **kelengkapan desain** (1.46–1.52, 2.16–2.19, 3.17–3.39, 4.09–4.20), sisa Fase 1–5 (1.45, 3.25, 3.31, 3.33, 3.35, 3.36, 4.18, 4.19, 5.06, 6.04), dan **edit bareng** (6.06–6.08) sudah dibuat dan perlu dites designer. Sumber dan lisensi aset pihak ketiga: [THIRD_PARTY_ASSETS.md](./THIRD_PARTY_ASSETS.md). Lolos dites langsung di design.getberuang.com pada 2026-12-23: 1.45, 3.25, 3.31, 3.33–3.36, 3.38, 3.39, 4.18, 4.19, 5.06; sepuluh temuannya sudah dibetulkan. Putaran 2026-12-23 kedua menambahkan vector network, impor HTML dan Figma, cabang, tes dua akun, dan aksesibilitas; semuanya lolos tes otomatis di Chrome dan menunggu dicoba langsung (🧪). Tiga temuan putaran kedua juga: gunting pada bentuk tertutup, pesan saat panel dimuat, dan nama di daftar Teks di garis. Temuan dari mencoba langsung putaran itu (delapan di editor, satu di header situs) juga sudah dibetulkan: Flatten tidak lagi membuang garis terbuka, Undo setelah menggabungkan cabang membuka cabangnya lagi, baris status selalu menyebut pilihan yang sekarang, jarak di impor HTML, titik pada bentuk dasar, fokus setelah menghapus, dan nama duplikat.

## Status

| Tanda | Arti |
|---|---|
| ⬜ | Belum dikerjakan |
| 🟡 | Sebagian sudah jadi |
| 🧪 | Sudah dibuat, masih perlu dites |
| 🐞 | Sudah dibuat, masih ada bug |
| ✅ | Selesai dan sudah dites |

**Cara update**
- Ganti tandanya setiap status fitur berubah. Untuk 🟡, 🧪, dan 🐞, tambahkan catatan singkat di belakangnya, misalnya: `🐞 1.12 Rotate: bergeser kalau multi-select`.
- ✅ hanya dipakai kalau fiturnya sudah dicoba langsung di editor, bukan cuma lolos build. Untuk sekarang, itu berarti lolos tes otomatis di Chrome; rasa pakainya tetap perlu dinilai designer.
- Nomor fitur jangan diubah. Fitur baru dapat nomor berikutnya di fase yang sama.

## Tujuan

Tool desain milik sendiri untuk graphic designer dan UI/UX, dengan rasa seperti Figma. Pembedanya: **catatan dan moodboard → desain → balik ke canvas space, atau lanjut ke kode**, semuanya di beRuang.

## Prinsip

1. **Data desain terpisah dari mesin gambar.** Dokumen adalah JSON rapi yang tidak bergantung ke CanvasKit.
2. **Semua perubahan lewat satu jalur.** Editan manual, AI, dan MCP memakai perintah yang sama, jadi semuanya bisa di-undo.
3. **Siap tumbuh dari awal.** Dokumen punya versi skema, ID tetap, dan urutan layer yang aman untuk multiplayer.
4. **Aturan layout mengikuti CSS flexbox**, supaya hasil ke kode akurat.
5. **Yang bisa pasti, jangan pakai AI.** Contohnya export kode.
6. **Editor dimuat hanya saat dibuka**, supaya halaman beRuang lain tetap ringan.
7. **Data user aman.** Akses selalu dicek per pemilik, dan pekerjaan tidak boleh hilang.

## Stack

| Bagian | Pilihan |
|---|---|
| UI | React + TypeScript + Vite |
| Mesin canvas | CanvasKit (Skia WASM) |
| State & undo | Zustand + riwayat snapshot |
| Database & file | Convex |
| Hosting | Cloudflare Pages |
| Multiplayer (nanti) | Yjs atau sinkronisasi Convex, diputuskan di Fase 6 |

---

## Fase 1: Fondasi editor

**Selesai kalau:** orang bisa membuat satu poster atau satu layar aplikasi sederhana, menyimpannya, membukanya lagi, dan meng-export hasilnya.

### Dokumen & mesin
- ✅ 1.01 Format dokumen: halaman → frame → group → layer
- ✅ 1.02 Versi skema, ID tetap, dan urutan layer (fractional indexing)
- ✅ 1.03 Render canvas dengan CanvasKit, tajam di semua level zoom
- ✅ 1.04 Sistem perintah + undo/redo
- ✅ 1.05 Pemuatan font: 15 font bawaan sebagai default + pencarian seluruh katalog Google Fonts (di-cache sekali, file font diunduh hanya saat dipakai), tunggu font siap saat export PNG/PDF & pemutar prototipe, render emoji & aksara non-Latin (Arab/RTL, CJK, Devanagari, Thai) dengan fallback otomatis, serta tetap merender jika font gagal dimuat

### Canvas & interaksi
- ✅ 1.06 Canvas tanpa batas: pan, zoom, zoom to fit
- ✅ 1.07 Select, multi-select, dan select dengan area
- ✅ 1.08 Masuk ke dalam group/frame (deep select)
- ✅ 1.09 Geser, termasuk dengan tombol panah
- ✅ 1.10 Resize, termasuk jaga proporsi, dari tengah, dan **Scale tool (K)** (teks, stroke, radius, dan shadow ikut berskala)
- ✅ 1.11 Frame bersarang, clip content, pindah layer antar frame
- ✅ 1.12 Rotate
- 🧪 1.13 Snapping, smart guides, dan ukuran jarak: _rasa dan kekuatan magnetnya perlu dinilai dengan tangan_
- 🧪 1.14 Align, distribute, dan rapikan jarak: _align sudah dicoba di editor; ratakan jarak baru lewat tes otomatis_
- ✅ 1.15 Copy, paste, duplicate, hapus, group/ungroup, **copy/paste style (Ctrl+Alt+C/V)**, dan **copy as PNG/SVG**
- 🧪 1.16 Shortcut ala Figma, menu klik kanan, dan **Command Palette (Ctrl+/)**: _belum semua shortcut dicoba satu per satu_

### Objek
- ✅ 1.17 Frame + preset ukuran (mobile, desktop, sosial media, poster)
- ✅ 1.18 Kotak, elips (**termasuk busur/pie/donat**), garis, panah, poligon, bintang
- ✅ 1.19 Teks: edit langsung di canvas, font, ukuran, berat, jarak, rata
- ✅ 1.20 Gambar: upload, drag & drop, paste, crop, fit/fill

### Tampilan layer
- ✅ 1.21 Fill warna dan gradient (termasuk **drag sudut gradient langsung di kanvas**), bisa lebih dari satu
- ✅ 1.22 Stroke (tebal, posisi, putus-putus, plus **line cap & corner join**)
- ✅ 1.23 Corner radius, termasuk per sudut
- ✅ 1.24 Opacity, shadow, layer blur, dan **background blur (glassmorphism)**
- 🧪 1.25 Color picker + eyedropper + **WCAG contrast checker**: _kontras AA/AAA sudah live di teks & Inspect; eyedropper belum dites_

### Panel
- ✅ 1.26 Panel layer: nama, urutan, sembunyikan, kunci
- ✅ 1.27 Panel properti yang mengikuti layer terpilih
- ✅ 1.28 Toolbar
- ✅ 1.29 Halaman (pages)
- ✅ 1.30 Constraints saat frame di-resize

### Simpan & hasil
- ✅ 1.31 Daftar file desain per space: buat, ganti nama, duplikat, hapus
- ✅ 1.32 Autosave ke Convex + status simpan yang jelas
- ✅ 1.33 Pekerjaan tetap aman saat offline atau koneksi putus
- ✅ 1.34 Export PNG/JPG per frame atau layer, dengan pilihan skala
- ✅ 1.35 Taruh hasil export sebagai gambar di canvas space
- ✅ 1.36 Kartu desain live di canvas space: preview ikut berubah, klik untuk membuka
- ✅ 1.37 Kuota storage dan batas plan (`maxDesigns`, `maxDesignSystems`, `maxDesignTokens`, `maxLibraryComponents` di tabel `plans` Convex + penegakan server-side, tampilan pemakaian di daftar Desain & Pengaturan, pesan batas jelas, serta dukungan override per-user di Admin Console)

### Kualitas
- ✅ 1.38 Tetap lancar dengan ratusan sampai ribuan layer
- ✅ 1.39 Tes otomatis untuk format dokumen, perintah, dan undo
- 🟡 1.40 Bahasa Indonesia & Inggris, plus aksesibilitas: _semua panel, jendela, dashboard, dan halaman bagikan lolos axe-core dan bisa dipakai dengan keyboard; belum didengar dengan screen reader sungguhan_, lihat [ACCESSIBILITY.md](./ACCESSIBILITY.md)
- ✅ 1.41 Desain ikut di backup/restore workspace (dokumen, versi, komentar, pengaturan share link tanpa token, design system/token/library komponen, gambar desain, serta ringkasan jumlah desain)
- ✅ 1.42 Desain di ruang bersama bisa dibuka dan diedit anggota (mengikuti aturan shared space)
- ✅ 1.43 Beberapa gaya dalam satu teks (font, ukuran, ketebalan, warna per kata) + **Text case (UPPER / lower / Title)**
- ✅ 1.44 Putar 90°, balik horizontal/vertikal, dan kunci rasio
- ✅ 1.45 Titik putar yang bisa dipindah: sembilan posisi atau tarik di canvas, nempel ke sudut dan tengah, dipakai juga oleh kolom rotasi dan putar 90°
- 🧪 1.46 Paragraf: daftar poin dan nomor per paragraf (ketik `- ` atau `1. `, Enter melanjutkan, Enter di butir kosong keluar), jarak antar paragraf, dan potong teks dengan "…" setelah sekian baris; jadi `<ul>`/`<ol>` di export kode. _Belum ada daftar bertingkat_
- 🧪 1.47 Foto ke dalam bentuk: jatuhkan foto ke bentuk, frame kosong, atau vektor tertutup dan foto itu jadi isinya (`Alt` untuk layer baru), plus **tempat foto** ("jatuhkan foto di sini") yang dipakai template; foto di kanvas juga bisa ditarik ke tempat foto
- 🧪 1.48 Ganti gambar tanpa mengubah ukuran, crop, filter, opasitas, dan efeknya (menu klik kanan, Command Palette, panel Isian)
- 🧪 1.49 Ukuran frame siap pakai per kategori (30 ukuran di `model/sizes.ts`, dengan tautan halaman resmi untuk media sosial, sampul, dan toko), bisa dicari dalam dua bahasa di Desain baru, Properti, dan Command Palette
- 🧪 1.50 Satuan cetak (mm, cm, inci) dan DPI per frame, margin, area aman, dan bleed sebagai garis bantu; PDF memakai ukuran dan bleed-nya, PNG bisa diekspor 300 dpi
- 🧪 1.51 Pengaturan ekspor tersimpan per layer, unduh semua sebagai ZIP (fflate), dan perkiraan ukuran file
- 🧪 1.52 Panel Semua alat: alat, efek, ukuran, dan pustaka per kategori dengan pencarian (memakai daftar Command Palette)
- 🧪 1.53 Yang baru masuk ke frame terpilih (atau frame milik layer terpilih): gambar, Enter, Aset, tempel, dan ikon. Frame yang di luar layar digeser masuk pandangan dulu. Aturannya di `model/place.ts` dan `spot.ts`
- 🧪 1.54 **Pindahkan ke frame…** (daftar dengan pencarian, juga ke halaman lain), **Tempel di tempat yang sama** (`Ctrl+Shift+V`), dan menu Salin/Potong/Tempel yang tetap jalan tanpa izin papan klip
- 🧪 1.55 Panel layer: menggulir sendiri saat menarik ke tepi, garis sisip terpisah jelas dari "Ke dalam sini", dan hanya baris yang berubah yang digambar ulang
- 🧪 1.56 Urutan layer memberi kabar ("paling belakang di Kartu, 1 dari 5"), beberapa layer berputar sebagai satu, dan ajakan mengelompokkan kalau ada layer di atas bentuk yang diputar
- 🧪 1.57 Kolom angka: isian yang ditinggal tetap dipakai setelah 0,8 detik atau saat layer lain dipilih; `+10`, `*2`, `/2`, `-=5` berlaku untuk tiap layer walau nilainya berbeda; warna yang sama di beberapa layer diubah sekaligus
- 🧪 1.58 Layer baru memakai gaya yang terakhir dipakai, atau warna yang terbaca di latarnya (`model/defaults.ts`)
- 🧪 1.59 Pemeriksa kontras menghitung apa yang benar-benar ada di belakang teks, termasuk semua transparansi, dan bilang kalau tidak bisa dipastikan (foto, blend, mask) (`model/backdrop.ts`)
- 🧪 1.60 Ekspor: salin PNG, beberapa frame atau semua frame jadi satu ZIP, sampai 16.384 px, dan **Simpan online** dengan tautan yang bisa dibagikan (`convex/designExports.ts`)
- 🧪 1.61 Pemutar: halaman panjang tampil selebar layar dan bisa digulir, dengan zoom; bingkai perangkat menggulir di dalamnya. Gambar kecil di daftar desain memakai bagian atas halaman panjang

---

## Fase 2: Sistem desain (inti Figma)

**Selesai kalau:** orang bisa membangun UI satu aplikasi dengan komponen yang dipakai ulang.

- ✅ 2.01 Auto layout: arah (Row, Column, **2D Grid**), kolom, gap, row-gap, padding, perataan, wrap, dan export CSS Grid + Tailwind
- ✅ 2.02 Ukuran fixed, hug, dan fill, termasuk min/max
- ✅ 2.03 Posisi absolute di dalam auto layout
- ✅ 2.04 Layout grid dan ruler/guides (Shift+R, tarik guide dari penggaris, snap ke guide)
- ✅ 2.05 Komponen, instance, dan **panel Assets**
- ✅ 2.06 Override di instance, reset per properti (chip override), reset semua, dan detach
- ✅ 2.07 Variants dan component properties (varian + **properti teks & boolean tampil/sembunyi**)
- ✅ 2.08 Slots (frame slot di komponen, isi bebas diganti di instance termasuk nested instance, bertahan saat komponen asal diedit / reload / riwayat versi / export React, ikon & badge di panel Layer/Properti, serta tombol Reset slot)
- ✅ 2.09 Styles warna, teks, dan efek (shadow tokens)
- ✅ 2.10 Variables / design tokens (warna dengan mode, spacing, radius, shadow, boolean untuk visibilitas layer, serta alias semantik → primitif dengan pencegahan siklus, sinkron Convex, Inspect, Copy for AI, dan export CSS/Tailwind/JSON)
- ✅ 2.11 Mode variables, misalnya light/dark
- ✅ 2.12 Library komponen yang dipakai lintas file (Space Library di tab Aset + publikasi ke Ruang)
- ✅ 2.13 Cari dan ganti layer, teks, font, atau warna sekaligus di seluruh file
- 🧪 2.14 Taruh komponen live di canvas space: _memakai jalur kartu live yang sama dengan frame, belum dicoba khusus komponen_
- ✅ 2.15 Starter kit komponen UI (Button 3 varian, Input, Badge, Card, Navbar, Tab Bar, Modal Dialog — Auto Layout)
- 🧪 2.16 Kisi foto / kolase 2, 3, 4, dan 6 kotak (10 susunan) dari auto layout + tempat foto; foto yang dipilih langsung mengisi kotaknya
- 🧪 2.17 Salin frame ke beberapa ukuran sekaligus: latar mengikuti tepi, constraint dihormati, layer lain tetap proporsional. _Belum memindah susunan teks untuk rasio yang sangat berbeda_
- 🧪 2.18 Tabel dari auto layout: tambah/hapus baris dan kolom, judul, garis, warna, edit semua sel, tempel dari spreadsheet
- 🧪 2.19 18 komponen baru di Kit UI: formulir, tabel, navigasi, kartu produk, dan versi ponsel, dalam dua bahasa
- 🧪 2.20 Frame biasa bisa **hug isi** (lebar atau tinggi) tanpa auto layout; Shift+A menjadikan bentuk di belakang teks sebagai tombolnya
- 🧪 2.21 Satu komponen dari seluruh pilihan, menu **Ganti komponen…**, dan Kit UI yang memakai style teks file: ke dalam frame masuk sebagai instance, komponennya di samping layar
- 🧪 2.22 **Duplikat jadi versi mobile** (390 px): ukuran teks lewat peta (80→46, 56→32, 20→17), style kembar di grup "Mobile" (jumlahnya disebut di pemberitahuan), kolom jadi bertumpuk (`model/mobile.ts`). _Salinan berdiri sendiri: mengubah teks desktop tidak mengubah yang mobile_ Mockup HP, instance, benda miring, dan kartu dipindah utuh dan hanya diskalakan; angka tetap bersama labelnya dalam 2 kolom; dua tombol bersebelahan; link navigasi disembunyikan dan diganti tombol menu.
- 🧪 2.23 Style teks diberi nama saat disimpan, bisa diganti namanya, dan bisa membiarkan ketebalan dan jarak huruf milik teksnya

---

## Fase 3: Graphic design

**Selesai kalau:** designer bisa membuat logo, ikon, dan poster tanpa pindah aplikasi.

- ✅ 3.01 Pen tool dan edit titik/kurva (ujung garis yang lepas ditandai, jadi hasil potong & sambung kelihatan)
- ✅ 3.02 Pencil / gambar bebas (Shift+P, otomatis dihaluskan jadi vector Bézier)
- ✅ 3.03 Boolean: gabung, potong, iris, exclude
- ✅ 3.04 Masking
- 🧪 3.05 Blend mode: 17 mode (termasuk Hue, Saturation, Color, Luminosity, Plus lighter) untuk layer **dan per fill**, sama di kanvas, prototipe, PNG, SVG, dan PDF: _PDF tidak mengenal Plus lighter, jadi halaman itu disimpan sebagai gambar_
- ✅ 3.06 Outline stroke (`Ctrl+Shift+O` via Skia path stroking), flatten (`Ctrl+E`), ubah teks jadi path, dan **Tidy Up** otomatis
- ✅ 3.07 Teks mengikuti path (teks bisa ditempel ke path vektor atau elips mana pun, dengan pengaturan offset awal, perataan awal/tengah/akhir, balik sisi, tetap editable, serta export SVG `<textPath>`)
- ✅ 3.08 Tipografi lanjutan: OpenType (ligatur, angka tabular/klasik, small caps yang dibuat otomatis kalau font tidak punya, stylistic sets saat tersedia di font) dan slider sumbu variable font (`wght`, `wdth`, `slnt`, `opsz`, serta sumbu kustom) yang tampil di kanvas, editor teks, dan export CSS
- ✅ 3.09 Upload font sendiri (`.woff2`/`.ttf`/`.otf` per Ruang, validasi tipe + magic bytes + ukuran, simpan di Convex Storage dengan batas paket `maxCustomFonts`/`maxFileSizeKb`/`maxStorageMb`, ikut backup & restore, serta langsung muncul di pemilih font dengan nama asli dari file; penyimpanannya dibebaskan kalau tidak ada desain yang memakainya)
- ✅ 3.10 Import dan export SVG (import menyimpan teks sebagai layer teks editable beserta font/gaya/multi-baris, serta gambar tersemat `data:image/*` maupun tertaut `https://` dengan round-trip export SVG)
- ✅ 3.11 Export PDF dan WebP (PDF vektor asli dengan path Bézier, shading gradien, teks yang bisa diseleksi, embed TrueType `/FontFile2` + fallback Type1 standar untuk WOFF2, plus opsi PDF Raster sebagai fallback)
- ✅ 3.12 Penyesuaian gambar: exposure, kontras, saturasi (Skia ColorMatrix + CSS filter)
- ✅ 3.13 Pattern, texture, dan noise (fill Noise: intensitas, ukuran, mono/berwarna, opasitas; fill Pattern dari gambar atau frame: skala, jarak ubin, offset X/Y; bisa ditumpuk bersama fill lain di kanvas, prototipe, PNG/PDF, dan export CSS/React `backgroundImage`)
- ✅ 3.14 Warna OkLCH dan Display P3 (tab OkLCH di color picker dengan input `oklch()`, slider L/C/H, salin `oklch()`, output Display P3 di kanvas Skia & CSS saat layar mendukung dengan fallback sRGB hex otomatis)
- 🧪 3.15 Vector network, kuas, dan shape builder: satu titik bisa punya tiga garis atau lebih, tiap area tertutup bisa diwarnai sendiri dengan **ember cat** (`Shift+B`, `Alt` mengosongkan; juga di tempat garis hanya bersilangan), dan garis bisa ditekuk (tarik), dipecah (klik), disambung (pilih dua titik), atau dihapus (`Alt`+klik). Pena bisa bercabang dari titik atau garis mana pun. Pisau, gunting, penghapus, boolean, transformasi bebas, SVG, dan PDF mengikuti. Titik persegi, elips, dan poligon langsung bisa diedit (klik dua kali atau **Edit titik**); bentuknya baru jadi vektor saat titiknya diubah, dalam satu langkah Undo. Flatten (`Ctrl+E`) mempertahankan garis terbuka: di vektor yang sama kalau goresannya sama dan tanpa isian, kalau tidak sebagai layer sendiri. Kuas (`B`) dan Shape Builder (`Shift+M`) seperti sebelumnya
- 🧪 3.16 PDF siap cetak: bleed (`3 mm` / `5 mm`), `/BleedBox`, `/TrimBox`, tanda potong, dan CMYK sungguhan dengan profil FOGRA39 (warna, foto, dan gradien; angkanya sama dengan Little CMS), plus pratinjau warna cetak di canvas. _Belum bersertifikat PDF/X, dan profil lain belum ada_
- 🧪 3.17 Masking lengkap: beberapa bentuk jadi satu mask tanpa digabung, balik mask, mask menurut terang (luminance), potong ke layer di bawah (`Ctrl+Alt+Shift+M` atau Alt+klik di antara dua layer), matikan mask tanpa menghapus, serta tanda mask di panel Layer. Export SVG `<mask>`, PDF, dan kode
- 🧪 3.18 Glif dan fitur font: ekor hias (`swsh`, `cswh`), alternatif (`salt`), `calt`, `titl`, `ornm`, `ss01`-`ss20`, `cv01`-`cv99`, berlaku per huruf terpilih; panel Glif menampilkan semua bentuk lain dari satu huruf; huruf penggantinya ikut di PDF. _File Google Fonts dari web sudah dibuang fitur-fiturnya, jadi 8 font lengkap (OFL) dibawa sendiri oleh editor; font unggahan juga bisa_
- 🧪 3.19 Transformasi bebas: miringkan (skew), tarik 4 sudut, perspektif, serta lengkungan 3 × 3 dan 4 × 4 untuk gambar, vektor, grup, dan teks yang tetap bisa diedit. Ctrl di sudut, Ctrl+Shift untuk perspektif, Ctrl di sisi untuk skew. _Isi di dalam grup yang dilengkungkan bisa diklik, tapi kotak pilihannya mengikuti bentuk aslinya saat digeser_
- 🧪 3.20 Laso (`Q`): lingkari layer, atau titik vektor saat mengedit bentuk
- 🧪 3.21 Pengulangan (repeat) berderet dan melingkar tanpa menyalin layer: jumlah, jarak, sudut, salinan tegak; bisa dijadikan layer biasa. _Kotak grup dan auto layout tetap menghitung layer aslinya saja_
- 🧪 3.22 Goresan berlebar beda (`Shift+W`): tarik garis di titik mana pun, atau isi angka per titik; Outline stroke mempertahankan bentuknya. _Garis putus-putus tidak berlaku untuk goresan ini_
- 🧪 3.23 Pilih beberapa titik vektor sekaligus (Shift+klik, kotak seleksi, laso): geser, rata, hapus, sudut/halus, lebar
- 🧪 3.24 Penghapus (`E`) untuk bentuk, garis, dan goresan kuas (Skia PathOps); garis tanpa isian jadi bentuk saat terpotong
- ✅ 3.25 Pisau (`Shift+K`) dan gunting (`Shift+C`): tiap potongan jadi layer sendiri; foto tidak bergeser, ujung panah tetap di tempatnya
- 🧪 3.26 Pendar luar dan dalam (outer/inner glow) dengan warna, blur, dan sebaran. _Sebaran hanya untuk bentuk, bukan teks dan grup_
- 🧪 3.27 Blur bertahap (progressive) untuk layer dan latar: arah, mulai, dan penuh. _Blur latar tidak ada di SVG (diberi catatan saat export); blur layer bertahap diekspor sebagai gambar di SVG dan kode_
- 🧪 3.28 Filter foto: suhu, rona, area terang, area gelap, kesegaran warna, hue, ketajaman, dan vinyet (shader SkSL, tidak mengubah file asli). _SVG dan PDF memakai gambar jadi untuk foto berfilter; export kode hanya untuk filter yang tidak dimiliki CSS_
- 🧪 3.29 11 filter foto sekali klik (Hangat, Sejuk, Cerah, Film, Retro, Pudar, Senja, Hutan, Petang, Mono, Noir) dari penggeser 3.28, tetap bisa diubah
- 🧪 3.30 Duotone dan peta gradien (2 atau 3 warna) dengan 10 pilihan siap pakai dan kekuatan
- ✅ 3.31 Levels dan curves untuk foto: per saluran warna, dengan histogram dan level otomatis
- 🧪 3.32 Tekstur sebagai efek: bintik di atas seluruh layer termasuk bayangannya; diekspor sebagai gambar di SVG, PDF, dan kode
- ✅ 3.33 Halftone (titik, garis, cetak warna) dan bokeh dengan bagian tengah yang bisa tetap tajam. Moiré belum.
- ✅ 3.34 Efek teks siap pakai: bayangan, terangkat, garis tepi, neon, gema, geser, glitch (semuanya isian, garis, dan bayangan biasa), plus penggeser lengkung satu baris
- ✅ 3.35 Teks melengkung siap pakai: 9 bentuk dengan satu slider, bisa dilanjutkan dengan titik kisi
- ✅ 3.36 Teks vertikal: huruf tegak, kolom dari kanan atau kiri. _Di HTML, jarak huruf Latin sedikit lebih renggang karena aturan browser; SVG dan PDF sama persis_
- 🧪 3.37 Jejak gambar jadi vektor (imagetracerjs) dengan pilihan logo, ilustrasi, dan poster foto serta jumlah warna 2–32; satu bentuk per warna, gambar asli disembunyikan
- ✅ 3.38 Grafik dari data (batang, garis, area, lingkaran, donat) sebagai vektor, data diubah di tabel kecil (d3-shape)
- ✅ 3.39 Kode QR vektor dari tautan atau teks (qrcode-generator), kotak atau sudut lembut; dibaca ulang dengan dekoder terpisah
- 🧪 3.40 Tanda seperti ✦ ● → ↗ digambar dengan font cadangan (Inter, lalu Noto Sans Symbols 2, Symbols, dan Math dari Google Fonts), dan panel memberi tahu kalau tidak ada font yang punya
- 🧪 3.41 Efek teks jadi satu kesatuan: warna dan kekuatannya diubah bersama, warna awalnya diambil dari file
- 🧪 3.42 Potong foto: penggeser searah dengan gambarnya, pratinjau kecil yang bisa diseret, dan ganti foto dari panel Foto tanpa mengubah potongannya

---

## Fase 4: Nyambung dengan beRuang

**Selesai kalau:** ide di moodboard bisa jadi desain tanpa download dan upload manual.

- ✅ 4.01 Tarik/masukkan gambar dari moodboard/canvas langsung ke editor (tab Ref)
- ✅ 4.02 Palet warna dari moodboard jadi token warna dengan 1 klik (tab Ref)
- ✅ 4.03 Panel referensi di samping editor (tab Ref: moodboard, palet, dan catatan ruang)
- ✅ 4.04 Hubungkan desain dengan catatan, todo, dan connections (layer/frame bisa ditautkan ke catatan & tugas dan tampil sebagai pin marker di kanvas, desain ikut muncul di Peta Koneksi, dan klik tautan di Catatan/Tugas/Peta langsung melompat ke layer terkait)
- ✅ 4.05 Desain ikut muncul di pencarian global beRuang (`Ctrl+K`) lintas ruang + draf lokal offline
- ✅ 4.06 Riwayat versi bernama: simpan milestone, lihat daftar, hapus, dan pulihkan (undoable)
- ✅ 4.07 Mode presentasi & pemutar prototipe layar penuh (navigasi panah / hotspot klik & hover)
- ✅ 4.08 Template buatan sendiri ("Simpan sebagai template" dari menu klik kanan frame & tab Aset, tampil di "Template saya" sejajar Starter UI Kit pada daftar desain baru & panel Aset, ganti nama/hapus, insert jadi layer editable dengan instance komponen tetap terhubung, dan menghitung batas `maxTemplates` di tabel `plans`)
- 🧪 4.09 Galeri template bawaan: 41 template asli dalam 12 kategori, teks Inggris dan Indonesia, dengan kategori, pencarian, dan gambar kecil di dialog Desain baru dan panel Aset; tidak dihitung ke batas template. Cara membuatnya: [templates/README.md](./templates/README.md)
- 🧪 4.10 Tekstur bawaan CC0: kertas, kertas terlipat, bintik film, grunge, kain, beton; sebagai layer baru atau isian (pattern untuk yang bisa diulang)
- 🧪 4.11 16 pasangan font judul + isi dari Google Fonts, dipasang sekali klik ke teks terpilih atau disisipkan sebagai judul + teks
- 🧪 4.12 Mockup buatan sendiri (ponsel, tablet, laptop, monitor, browser, poster berbingkai, tumpukan kertas) dengan 4 sudut pandang; menyesuaikan bentuk frame dan ikut berubah langsung. _Berfungsi untuk frame di file yang sama_
- 🧪 4.13 Pustaka ikon: Lucide, Tabler, dan Phosphor (9.400+ ikon) jadi vektor editable, dimuat per kumpulan saat dibuka, pencarian juga mengerti kata Indonesia sehari-hari
- 🧪 4.14 Pustaka bentuk: panah, gumpalan, lencana, pemisah, balon bicara, bingkai foto, dan stiker buatan sendiri
- 🧪 4.15 Tiga desain contoh tampil otomatis di ruang yang belum punya desain; baru jadi desain (dan dihitung ke batas paket) saat dibuka
- 🧪 4.16 20 gradien dan 14 palet siap pakai, plus palet dari satu warna (culori, OkLCH)
- 🧪 4.17 780 emoji dari Noto Emoji v2.034 (Apache 2.0) sebagai vektor, dimuat per kelompok. _198 contoh dibandingkan dengan gambar aslinya: rata-rata beda 1% piksel_
- ✅ 4.18 Foto gratis (CC0 dan CC BY saja) dari Wikimedia Commons, dengan kredit yang ikut ke ekspor. _Bukan Openverse: tanpa kunci terdaftar cuma 10 pencarian per hari_
- ✅ 4.19 Ilustrasi Open Peeps (CC0): rakit orang sendiri atau pilih yang sudah jadi, masuk sebagai vektor, warna garis, kulit, dan baju bisa diganti
- 🧪 4.20 Kit merek per ruang: logo, warna, font, dan template merek, di atas Design System ruang; tersedia juga di panel Aset
- 🧪 4.21 Foto modern: sekitar 30.900 foto Unsplash berlisensi CC0 di Wikimedia Commons, saringan orang, bentuk, dan warna; orang terkenal, lukisan, dan foto lama disembunyikan. Kalau `PEXELS_API_KEY` dipasang di Convex, Pexels ditanya lebih dulu. _Bagian Pexels baru dites dengan jawaban tiruan_ Saringan terus mengambil halaman berikutnya sampai dapat 24 foto, dan judul yang memuat kata kuncinya didahulukan.
- 🧪 4.22 Ikon punya ukuran, warna, dan tebal garis sejak dimasukkan; garisnya ikut membesar, dan ikonnya bisa diganti

---

## Fase 5: Desain ke kode

**Selesai kalau:** AI coding agent bisa membuat halaman yang mirip desain tanpa menebak dari screenshot.

- ✅ 5.01 Mode inspect / Dev mode (Shift+D, hanya baca, jarak otomatis saat hover, token, desktop & bottom sheet HP)
- ✅ 5.02 Copy CSS (per layer dengan CSS variable & nilai asli)
- ✅ 5.03 Export HTML/CSS dan Tailwind v4 tanpa AI
- ✅ 5.04 Export React + TypeScript + Tailwind v4 (termasuk komponen semantik dan props otomatis tanpa AI)
- ✅ 5.05 Export design tokens (CSS Variables, Tailwind v4 `@theme`, dan JSON `beruang.tokens.v1`)
- ✅ 5.06 Copy for AI: struktur desain + token + HTML/CSS + screenshot dalam satu salinan (bisa dimatikan)
- ⬜ 5.07 MCP server baca: daftar file, struktur, token, screenshot
- ⬜ 5.08 MCP mengirim desain besar per bagian, supaya tidak boros token
- ⬜ 5.09 MCP server tulis, dengan izin dan undo
- ⬜ 5.10 Hubungkan komponen desain dengan komponen di kode
- 🧪 5.11 Import halaman web: tempel atau unggah HTML dengan CSS-nya (inline dan tag style) jadi frame, auto layout, teks, gambar, dan bentuk. Tata letaknya dihitung browser di bingkai tertutup tanpa skrip; auto layout hanya dipakai kalau posisinya sama (jarak dibulatkan ke piksel utuh). Margin dan padding tautan dalam satu baris ikut terjaga. Di akhir ada daftar yang tidak ikut
- 🧪 5.12 Import dari Figma lewat tautan dan token pribadi (REST API resmi, gratis): frame, group, auto layout, teks dan font, vektor dan warnanya per area, gambar, efek, komponen, varian, dan salinannya. Token hanya dikirim dari browser ke Figma dan tidak pernah disimpan. **Copy as SVG** dari Figma juga bisa ditempel, termasuk foto, bayangan, dan mask-nya. _Dites dengan data buatan sesuai dokumentasi Figma, belum dengan file sungguhan_

---

## Fase 6: Prototype & kolaborasi

**Selesai kalau:** tim bisa mengerjakan, mencoba, dan mereview satu desain bersama.

- ✅ 6.01 Prototype: mode Prototipe dengan panah alur, tarik konektor `+` antar frame, klik, hover, kembali
- ✅ 6.02 Transisi (instant, dissolve, slide kiri/kanan/atas) dan overlay
- ✅ 6.03 Preview prototype dengan bingkai Ponsel, Tablet, Desktop, dan langsung bisa diputar di HP
- 🧪 6.04 Share link dengan izin lihat, komentar, atau edit: siapa pun bisa melihat; berkomentar dan mengedit perlu masuk akun. Izin dicek server di setiap permintaan, jadi langsung berhenti saat dicabut
- ✅ 6.05 Komentar pin di kanvas (`C`), balas thread, resolve/reopen, dan hapus (sinkron Convex + ruang bersama)
- 🧪 6.06 Multiplayer: edit bareng secara real-time untuk pemilik, anggota ruang, dan tamu dengan link edit. Rancangan dan aturannya di [realtime-editing.md](./realtime-editing.md). _Satu teks hanya bisa diketik satu orang pada satu waktu_
- 🧪 6.07 Kursor dan selection orang lain, dengan nama dan warna, dan daftar siapa yang sedang membuka desain
- 🧪 6.08 Undo hanya membatalkan perubahan sendiri
  - Dites otomatis dengan dua akun di dua Chrome dan backend Convex lokal (`npm run test:live`, bagian dari `npm test`): geser, ketik, hapus, ubah bersamaan, offline, buka lagi, dan akses dicabut.
- 🧪 6.09 Cabang (branch): salinan desain untuk mencoba sesuatu, dibandingkan berdampingan dengan desainnya (ditambah, dihapus, diubah), lalu digabungkan. Layer yang berubah di dua sisi ditanyakan satu per satu; perubahan yang hanya ikut bergeser karena auto layout atau group tidak dianggap bentrok. Undo atas penggabungan membuat cabangnya bisa digabungkan lagi. Izinnya sama dengan desainnya, dan ukurannya dihitung ke penyimpanan pemilik ruang

---

## Fase 7: AI

**Selesai kalau:** AI mempercepat kerja designer, dan designer tetap memegang kendali.

### Aturan AI
- ⬜ 7.01 Perubahan AI bisa dilihat dulu, dikonfirmasi, dan di-undo per batch
- ⬜ 7.02 Batas pemakaian dan biaya per plan
- ⬜ 7.03 Hasil AI selalu berupa layer yang bisa diedit, bukan gambar flat

### Bantuan kecil
- ⬜ 7.04 Beri nama layer otomatis
- ⬜ 7.05 Tulis ulang, pendekkan, dan terjemahkan teks
- ⬜ 7.06 Isi konten contoh yang realistis
- ⬜ 7.07 Cek kontras, konsistensi, dan aksesibilitas
- ⬜ 7.08 Rapikan layout dan ubah ke auto layout

### Membuat & mengubah desain
- ⬜ 7.09 Bear mengedit layer terpilih lewat perintah teks
- ⬜ 7.10 Prompt → desain
- ⬜ 7.11 Moodboard + catatan → arah desain
- ⬜ 7.12 Beberapa variasi sekaligus untuk dibandingkan
- ⬜ 7.13 AI memakai komponen dan token milik user
- ⬜ 7.14 Screenshot → desain yang bisa diedit
- ⬜ 7.15 Resize pintar ke banyak ukuran
- ⬜ 7.16 AI membaca komentar dan mengusulkan perbaikan

### Gambar
- ⬜ 7.17 Hapus background di browser (BiRefNet_lite, MIT, lewat transformers.js); menunggu fase AI
- ⬜ 7.18 Buat dan edit gambar
- ⬜ 7.19 Ubah gambar jadi vector

## Aksesibilitas

Yang dicek otomatis, daftar cek untuk NVDA dan VoiceOver, dan aturan untuk fitur baru ada di [ACCESSIBILITY.md](./ACCESSIBILITY.md).

**Masih perlu didengar orang dengan screen reader sungguhan:** daftar cek di dokumen itu, kursor dan perubahan orang lain saat mengedit bareng, dan mode kontras tinggi Windows.

**Belum bisa tanpa mouse:** menggambar garis bebas (pensil, kuas, pena, laso, pisau), menarik titik lengkungan, dan crop langsung di canvas. Crop punya slider di panel sebagai gantinya.

---

## Fase 8: Ide jauh ke depan

Belum dijanjikan. Dikerjakan hanya kalau user benar-benar butuh.

- ⬜ 8.01 Motion: timeline, easing, export video/GIF
- ⬜ 8.02 Shader dan efek visual
- ⬜ 8.03 Layer yang dihasilkan script, misalnya chart dan pola
- ⬜ 8.04 Plugin
- ⬜ 8.05 Banyak aset sekaligus dari spreadsheet (CSV)
- ⬜ 8.06 Komponen kode hidup di canvas
- ⬜ 8.07 Beberapa AI agent bekerja paralel
- ⬜ 8.08 Aplikasi desktop dan font lokal
- ⬜ 8.09 Galeri template komunitas

## Tidak dikejar

Supaya fokus, hal ini di luar rencana: backend/CMS builder, hosting website, dan fitur admin enterprise seperti SCIM.

## Pelajaran dari riset

Dari [dokumen riset](./research/design-tools-2026-12.md) (Desember 2026), hanya sebagai referensi. Klaim di dalamnya belum dicek ulang ke sumber asli.

| Tool | Yang ditiru | Yang dihindari |
|---|---|---|
| Figma | Rasa editor, auto layout, komponen, variables, pen tool | Produk melebar ke mana-mana sampai rumit |
| Paper | Dekat dengan CSS, warna OkLCH/P3 | Komponen dan mode tema datang belakangan |
| Pen.dev | Format JSON terbuka, komponen asal + instance | Verifikasi AI dengan screenshot berulang yang boros token |
| Subframe | Export kode yang pasti tanpa AI, aturan desain untuk AI | Tanpa vector bebas, perubahan MCP tidak bisa di-undo biasa |

## Catatan keputusan

| Tanggal | Keputusan | Alasan |
|---|---|---|
| 2026-12-19 | Arah produk seperti Figma, bukan Canva | Target graphic designer dan UI/UX |
| 2026-12-19 | Mesin canvas: CanvasKit | Terbukti di prototype: 3.000 layer tetap sekitar 6 ms per frame (RTX 2060) |
| 2026-12-19 | Undo memakai snapshot, bukan Immer | Lebih sederhana dan cepat; layer yang tidak berubah dipakai bersama |
| 2026-12-19 | Dua perangkat bentrok: versi lokal jadi salinan | Tidak ada pekerjaan yang hilang |
| 2026-12-19 | Isi instance disimpan sebagai layer biasa | Render, klik, dan export tidak perlu aturan khusus |
| 2026-12-19 | Fondasi editor dulu, AI belakangan | AI butuh format dokumen dan sistem perintah yang matang |
| 2026-12-20 | Design System per-space: 1 file `"Design System"` tersemat, update lewat badge `"Review & update"`, Tailwind v4 `@theme`, MCP CLI lokal `npx beruang-mcp` | Satu sumber kebenaran per space tanpa merusak layar lain diam-diam; detail di [design-system-and-handoff.md](./design-system-and-handoff.md) |
