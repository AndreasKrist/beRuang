# beRuang Design Editor: Catatan Pengembangan

Pasangan dari [design-editor-roadmap.md](./design-editor-roadmap.md). Bedanya:

| File | Menjawab |
|---|---|
| Roadmap | Fitur apa yang harus ada, dan sudah sampai mana |
| File ini | Fitur yang **sudah ada** masih bisa dibuat lebih baik di bagian mana, dan ide baru yang belum dijadwalkan |

**✅ di roadmap berarti fondasinya jalan, bukan berarti sudah mentok.** Hampir semua fitur masih bisa ditambah jenis, varian, pengaturan, atau kenyamanannya. Semua itu dikumpulkan di sini supaya tidak hilang. Isi file ini adalah pengetahuan, **bukan daftar tugas yang sudah disetujui**.

## Cara pakai (untuk AI agent dan kontributor)

1. Baca roadmap dulu untuk tahu fokus sekarang. File ini dibuka saat diminta memperbaiki, menambah variasi, atau mencari ide berikutnya.
2. Jangan mengerjakan ide dari sini tanpa diminta. Kalau diminta memilih, utamakan **Dampak tinggi**, lalu yang paling sering mengganggu pemakaian sehari-hari.
3. Kalau satu ide mulai dikerjakan, beri nomor baru di fase yang sesuai di roadmap, lalu hapus barisnya dari sini atau sisakan bagian yang belum dikerjakan.
4. Kalau selesai membuat fitur tapi sengaja menyederhanakan sesuatu, tulis penyederhanaannya di sini.
5. Cek kodenya sebelum percaya file ini, karena bisa ketinggalan dari kondisi terbaru.

**Dampak:** 🔥 tinggi · 👍 sedang · 💭 enak kalau ada. Angka di kolom pertama adalah nomor fitur di roadmap.

---

## Pengembangan fitur yang sudah ada

### Canvas & objek
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.05 | 15 font, huruf Latin | Pratinjau font di daftar, pencarian, font terakhir dipakai, seluruh Google Fonts, emoji, aksara lain | 🔥 |
| 1.10 | Resize, kunci rasio | **Scale tool** (K) yang ikut membesarkan teks, stroke, dan efek | 🔥 |
| 1.12 | Putar bebas, 90°, dan balik. Teks yang dibalik tetap terbaca, isi instance tidak ikut dibalik | Pindahkan titik putar, efek cermin untuk teks | 💭 |
| 1.13 | Snapping ke tepi, tengah, dan jarak sama | Atur kekuatan, matikan/nyalakan, ubah jarak langsung dengan menarik celahnya | 👍 |
| 1.18 | Kotak, elips, poligon, bintang, garis, panah | **Busur/pie/donat** dari elips, radius di poligon dan bintang, smooth corner, jenis kepala panah | 👍 |
| 1.43 | Gaya berbeda per kata. Warna kata belum bisa memakai warna bernama, tinggi baris masih satu per layer | Warna bernama per kata, link, daftar bernomor/bullet, huruf besar/kecil, jarak paragraf, potong dengan "…" | 🔥 |
| 1.20 | Crop langsung di canvas (termasuk gambar latar frame yang punya isi) | Mode tile, putar gambar di dalam frame | 👍 |
| 1.15 | Salin dan tempel layer | Salin sebagai PNG/SVG, tempel gaya saja (Ctrl+Alt+C/V), tempel menggantikan layer | 👍 |

### Tampilan layer
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.21 | Solid, linear, radial, angular, diamond, gambar + atur gradient di canvas | Mesh gradient (🟡 belum dikerjakan), pattern, video | 👍 |
| 1.22 | Ketebalan seragam + stroke per sisi (atas/kanan/bawah/kiri), dash, ujung & sudut garis | Pola dash bebas, ketebalan berubah sepanjang garis | 👍 |
| 1.24 | Shadow, inner shadow, layer blur | **Background blur (glass)**, spread shadow, blur bertahap, noise, texture | 🔥 |
| 1.25 | Hex, opacity, eyedropper | Input RGB/HSL/OKLCH, palet terakhir, cek kontras saat memilih warna | 👍 |
| 3.04 | Mask dari bentuk (alpha) | Mask dari terang-gelap (luminance), edit isi mask lebih cepat | 💭 |

### Panel & alur kerja
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.26 | Nama default sama semua ("Rectangle") | **Penomoran otomatis** ("Rectangle 1"), ganti nama banyak sekaligus, warna layer | 👍 |
| 1.27 | Semua bagian panel selalu terbuka | Lipat per bagian, label kecil di atas field, tombol komponen/mask/boolean di judul panel | 👍 |
| 1.28 | Semua alat berjajar | **Kelompokkan jadi dropdown** (bentuk, pena, teks) saat alat makin banyak | 👍 |
| 1.16 | Shortcut dan menu klik kanan | **Menu perintah** (Ctrl+/) untuk mencari semua aksi, halaman daftar shortcut | 🔥 |
| 2.13 | Cari layer, ganti teks | Ganti font dan warna di seluruh file, saring per jenis layer | 👍 |

### Sistem desain
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 2.01 | Auto layout satu arah dan wrap | **Grid 2 dimensi**, jarak baris dan kolom terpisah, baseline align, jarak negatif, urutan tumpukan | 🔥 |
| 2.04 | Grid kolom | Ruler dan garis bantu, grid baris, grid piksel, lebih dari satu grid per frame | 👍 |
| 2.05 | Daftar komponen berupa nama | **Panel Assets** dengan gambar, pencarian, folder, deskripsi, dan seret ke canvas | 🔥 |
| 2.06 | Reset semua perubahan sekaligus | Reset per bagian, kirim perubahan instance balik ke komponen asal | 👍 |
| 2.07 | Varian dengan properti | Properti boolean, teks, dan tukar instance; atur banyak varian sekaligus | 🔥 |
| 2.09 | Warna dan style teks | Style untuk efek, stroke, gradient, dan grid; kelompokkan dengan folder | 👍 |
| 2.10 | Variables khusus warna | **Angka, teks, dan boolean**, alias antar variable, dipakai untuk radius, jarak, dan ukuran | 🔥 |
| 2.11 | Maksimal 4 mode | Beberapa sumbu mode (tema × perangkat) | 💭 |
| 2.14 | Kartu live per layer | Pilih ukuran kartu, pratinjau lebih tajam, desain tampil di halaman utama beRuang | 👍 |

### Vector & file
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 3.01 | Pen tool + edit titik: tambah/hapus titik, potong path, sambung/tutup path, ubah sudut/halus | Pilih banyak titik sekaligus, tekuk garis langsung | 👍 |
| 3.03 | Boolean non-destruktif (bentuk asal tetap bisa diedit di dalam grup boolean, bisa ganti operasi live + Flatten) | — | 👍 |
| 3.06 | Flatten dan teks jadi path (satu bentuk per warna, garis bawah tidak ikut) | **Stroke jadi bentuk**, satu bentuk per huruf | 👍 |
| 3.10 | SVG masuk sebagai bentuk, teks dan gambar dilewati | Baca teks, gambar, mask, ujung garis, dan efek; export SVG dengan teks jadi path | 👍 |
| 3.11 | PDF berisi gambar | **PDF vector** dengan teks yang bisa dipilih, lalu bleed dan CMYK | 👍 |
| 1.34 | Export sekali jalan | Simpan pengaturan export per layer, export semua sekaligus dalam ZIP, pratinjau dan ukuran file | 👍 |

### Kode & AI
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 5.03 | HTML + CSS | **Tailwind**, React, Vue; tag yang sesuai isi; satuan rem | 🔥 |
| 5.06 | Salin struktur, warna, font, dan kode | Sertakan screenshot dan gambar asli, pilih framework, kirim hanya yang berubah | 🔥 |

### Simpan & kualitas
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.32 | Seluruh dokumen dikirim tiap simpan | Kirim hanya layer yang berubah; ini juga langkah awal multiplayer | 🔥 |
| 1.33 | Bentrok dua perangkat jadi salinan | Tampilkan bedanya dan gabungkan | 👍 |
| 1.38 | Lancar di 3.000 layer pada RTX 2060 | Uji di laptop tanpa GPU dan HP, cache gambar per frame | 👍 |
| 1.40 | Panel bisa dipakai lewat keyboard | Uji dengan screen reader, mode kontras tinggi | 👍 |

---

## Ide dari Figma

Diambil dari screenshot Figma yang dikirim pemilik proyek pada 2026-12-19. **Referensi, belum dijadwalkan.** Yang ditiru adalah kegunaannya, bukan tampilan atau asetnya.

| Yang terlihat | Kenapa menarik | Versi beRuang | Roadmap |
|---|---|---|---|
| **Rel ikon di kiri:** File, Agents, Assets, Tools, Variables | Panel kiri tidak penuh sesak saat fitur bertambah | Rel serupa: Layer, Aset, Warna & style, Bear, **Referensi** (moodboard dan catatan) | 2.05, 4.03 |
| **Assets:** pencarian, komponen file ini, UI kit (iOS, Material 3, Simple Design System) | Orang bisa mulai tanpa menggambar dari nol | Panel aset dengan starter kit buatan sendiri. UI kit pihak lain perlu dicek lisensinya dulu | 2.12, 2.15 |
| **Tools:** satu daftar untuk plugin, efek, dan alat AI, dengan pencarian dan kategori | Fitur tambahan gampang ditemukan tanpa memenuhi toolbar | Mulai dari alat bawaan: gradient map, mockup HP, pie chart, glow, bokeh, moiré, liquid metal. Plugin pihak ketiga belakangan | 8.02, 8.03, 8.04 |
| **Tab Prototype:** pilih perangkat, warna latar, orientasi, pratinjau, tarik garis antar frame | Alur aplikasi bisa dicoba sebelum dibuat | Hubungkan frame dan tombol Play dengan bingkai HP | 6.01–6.03 |
| **Pengalih mode** di toolbar, salah satunya **Dev Mode** | Designer dan developer melihat hal yang mereka butuhkan saja | Mode Inspect untuk ukuran, jarak, dan kode | 5.01 |
| **Tombol Share dan Play** di kanan atas | Dua hal yang paling sering dicari setelah desain jadi | Share link dan presentasi | 4.07, 6.04 |
| **Ikon AI di sudut layer terpilih** | AI dekat dengan benda yang sedang dikerjakan | Bear muncul di layer terpilih, hasilnya dikonfirmasi dulu | 7.09 |
| **Baris aksi di judul panel:** komponen, mask, boolean | Aksi penting tidak tersembunyi di klik kanan | Pindahkan aksi yang sama ke judul panel kanan | 1.27 |
| **Putar 90°, balik, dan kunci rasio** | Dipakai terus oleh graphic designer | Sudah ada di bagian Posisi | 1.44 |
| **Komentar** di toolbar | Masukan menempel di tempatnya | Komentar yang bisa dihubungkan ke todo beRuang | 6.05 |

## Ide khas beRuang

Hal yang tidak dikejar tool lain, jadi nilainya paling besar untuk produk ini:

- Palet dan pasangan font dari moodboard jadi warna dan style teks dengan satu klik.
- Catatan jadi isi desain, dan ikut berubah saat catatannya diedit.
- Todo menempel di layer ("ganti foto ini"), lalu muncul di tab Tugas.
- Beberapa versi desain ditaruh berdampingan di canvas space untuk dipilih.
- Bear membaca moodboard dan catatan satu ruang sebelum mengusulkan arah desain.

---

## Peta kode

| Bagian | Tempat |
|---|---|
| Bentuk data dokumen | `src/design/model/types.ts` |
| Jalur edit, undo, dan perbaikan file rusak | `src/design/model/document.ts` (kelas `Edit`), `src/design/editorStore.ts` |
| Perintah (geser, resize, grup, boolean, mask) | `src/design/model/commands.ts` |
| Auto layout, komponen, varian, style, vector | `layout.ts`, `components.ts`, `variants.ts`, `styles.ts`, `vector.ts` di folder yang sama |
| Gaya per kata, crop, balik | `richText.ts`, `crop.ts`, `flip.ts` di folder yang sama |
| Kotak teks dan crop di canvas, bentuk huruf | `src/design/ui/TextBox.tsx`, `src/design/ui/crop.ts`, `src/design/engine/glyphs.ts` |
| Export SVG, PDF, dan kode | `svgExport.ts`, `pdf.ts`, `codeExport.ts` di folder yang sama |
| Menggambar dengan CanvasKit | `src/design/engine/engine.ts` |
| Mouse, pena, dan garis bantu | `src/design/ui/pointer.ts`, `pen.ts`, `drawOverlay.ts` |
| Panel dan teks dua bahasa | `src/design/ui/`, `src/design/words.ts` |
| Simpan lokal dan cloud | `src/design/files.ts`, `localDb.ts`, `cloud.ts`, `convex/designs.ts` |
| Tes | `tests/design-model.test.mjs`, `tests/convex/designs.test.ts` |

**Yang harus dijaga saat mengembangkan**
- Folder `model/` tidak boleh mengimpor CanvasKit, React, atau DOM, supaya tetap bisa dites dengan Node dan dipakai AI/MCP.
- Semua perubahan dokumen lewat `Edit`. Jangan mengubah layer langsung, karena undo dan simpan bergantung ke sana.
- Field baru di layer dibuat opsional, supaya file lama tetap terbuka. Perubahan yang merusak file lama harus menaikkan `SCHEMA_VERSION` dan menyediakan konversinya.
- Field tampilan baru perlu dicek di lima tempat: render, instance (`LOOKS` di `components.ts`), export SVG, export kode, dan panel.
- Ukur lagi kecepatan dengan ribuan layer setelah mengubah render, hit-test, atau `Edit`.
