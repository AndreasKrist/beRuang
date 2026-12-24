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
| 1.05 | 23 font bawaan + Google Fonts, 16 pasangan font | Saran pasangan dari font yang sedang dipakai | 👍 |
| 1.12 | Putar bebas dan 90°, balik, titik putar yang bisa dipindah | Titik putar untuk beberapa layer sekaligus, efek cermin untuk teks | 💭 |
| 1.13 | Snapping ke tepi, tengah, dan jarak sama | Atur kekuatan, matikan/nyalakan, ubah jarak langsung dengan menarik celahnya | 👍 |
| 1.18 | Kotak, elips (busur/pie/donat), poligon, bintang, garis, panah, dan pustaka bentuk | Radius di poligon dan bintang, smooth corner, jenis kepala panah | 👍 |
| 1.43 | Gaya, daftar, dan jarak paragraf; potong dengan "…" | Daftar bertingkat, link, warna bernama per kata, tinggi baris per paragraf | 👍 |
| 1.20 | Crop langsung di canvas (termasuk gambar latar frame yang punya isi) | Mode tile, putar gambar di dalam frame | 👍 |

### Tampilan layer
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.21 | Solid, 4 jenis gradient + 20 siap pakai, gambar, pattern, noise | Mesh gradient, video | 👍 |
| 1.22 | Stroke per sisi, dash, ujung & sudut, ketebalan berubah sepanjang garis | Pola dash bebas, juga pada garis yang ketebalannya berubah | 💭 |
| 1.24 | Bayangan, pendar, blur (juga bertahap), background blur, tekstur | Spread untuk teks dan grup, pendar dan bayangan dalam untuk teks | 👍 |
| 1.25 | Hex, opacity, eyedropper | Input RGB/HSL/OKLCH, palet terakhir, cek kontras saat memilih warna | 👍 |

### Panel & alur kerja
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.26 | Nama default sama semua ("Rectangle") | **Penomoran otomatis** ("Rectangle 1"), ganti nama banyak sekaligus, warna layer | 👍 |
| 1.27 | Semua bagian panel selalu terbuka | Lipat per bagian, label kecil di atas field, tombol komponen/mask/boolean di judul panel | 👍 |
| 1.28 | Semua alat berjajar, ringkas di canvas sempit, dan panel Semua alat | **Kelompokkan jadi dropdown** (bentuk, pena, teks) | 👍 |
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
| 3.01 | Pen tool, pilih banyak titik, laso, penghapus, lebar per titik, pisau, gunting, bercabang, tekuk garis | Gradien dan foto untuk satu area, bukan hanya warna | 👍 |
| 3.03 | Boolean non-destruktif (bentuk asal tetap bisa diedit di dalam grup boolean, bisa ganti operasi live + Flatten) | — | 👍 |
| 3.06 | Flatten, teks jadi path, stroke jadi bentuk | Satu bentuk per huruf | 💭 |
| 3.10 | SVG masuk sebagai bentuk, teks (gaya per `<tspan>`), dan gambar; keluar dengan teks jadi bentuk | Baca mask dan efek dari SVG | 👍 |
| 3.11 | PDF vektor, bleed, crop marks, CMYK dengan profil FOGRA39, ukuran kertas per frame | Pilihan profil lain (GRACoL, kertas tanpa lapisan), file PDF/X bersertifikat, gradien di stroke | 👍 |
| 1.34 | Pengaturan export per layer, ZIP, ukuran file | Pratinjau hasil sebelum diunduh, nama file dengan pola | 💭 |

### Pustaka, data, dan merek
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 2.17 | Salin ke ukuran lain secara proporsional | Susun ulang isi saat rasionya jauh berbeda (poster ke banner) | 🔥 |
| 2.18 | Tabel dengan lebar kolom sama | Atur lebar kolom dengan menarik garisnya, gabung sel | 👍 |
| 3.21 | Repeat berderet dan melingkar | Kisi (dua arah), ukuran dan opasitas yang berubah tiap salinan, kotak grup ikut membesar | 👍 |
| 3.38 | Lima jenis grafik, digambar ulang tiap data berubah | Batang bertumpuk, gaya yang diubah tangan tidak hilang saat data berubah | 👍 |
| 4.09 | 41 template | Lebih banyak kategori, cari menurut warna, template dari ukuran yang dipilih | 👍 |
| 4.12 | Mockup buatan sendiri, 4 sudut pandang | Foto suasana, tangan, kaos, dan kemasan | 👍 |
| 3.25 | Pisau memotong gradien jadi gradien baru di tiap potongan | Gradien tetap menyambung seperti foto | 💭 |
| 4.21 | Foto Unsplash CC0 dan Wikimedia Commons, Pexels dengan kunci | Simpan favorit; warna dicari di server juga tanpa Pexels (sekarang dilihat di gambar kecilnya) | 👍 |
| 2.22 | Versi mobile adalah salinan lepas; mockup, instance, dan kartu hanya diskalakan utuh | Isi yang tetap terhubung dengan versi desktop, pilihan lebar lain, menu yang bisa dibuka di prototipe | 🔥 |
| 2.20 | Frame tanpa auto layout yang hug: sisa ruang di akhir sama dengan di awal | Atur sendiri ruang di akhir | 👍 |
| 4.20 | Logo, warna, font, template | Aturan pemakaian, beberapa versi logo, ganti seluruh desain ke merek dengan sekali klik | 👍 |

### Kode & AI
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 5.03 | HTML + CSS | **Tailwind**, React, Vue; tag yang sesuai isi; satuan rem | 🔥 |
| 5.06 | Struktur, warna, font, kode, dan screenshot | Sertakan gambar asli, pilih framework, kirim hanya yang berubah | 👍 |

### Simpan & kualitas
| No | Sekarang | Bisa dikembangkan jadi | Dampak |
|---|---|---|---|
| 1.32 | Hanya perubahan yang dikirim; file lengkap disimpan sesekali | Kirim file lengkap terkompresi | 💭 |
| 1.33 | Dua perangkat digabung per kolom layer | Tampilkan apa yang berubah selama kamu pergi | 👍 |
| 6.06 | Edit bareng, satu orang per teks | Mengetik bareng di satu teks, ikuti layar orang lain, yang hanya boleh melihat ikut melihat langsung | 👍 |
| 1.38 | Lancar di 3.000 layer pada RTX 2060 | Uji di laptop tanpa GPU dan HP, cache gambar per frame | 👍 |
| 1.40 | Semua kontrol bisa dipakai lewat keyboard, dicek axe-core | Tes screen reader sungguhan (daftarnya di roadmap), mode kontras tinggi | 👍 |

---

## Ide dari Figma

Diambil dari screenshot Figma yang dikirim pemilik proyek pada 2026-12-19. **Referensi, belum dijadwalkan.** Yang ditiru adalah kegunaannya, bukan tampilan atau asetnya.

| Yang terlihat | Kenapa menarik | Versi beRuang | Roadmap |
|---|---|---|---|
| **Rel ikon di kiri:** File, Agents, Assets, Tools, Variables | Panel kiri tidak penuh sesak saat fitur bertambah | Rel serupa: Layer, Aset, Warna & style, Bear, **Referensi** (moodboard dan catatan) | 2.05, 4.03 |
| **Assets:** pencarian, komponen file ini, UI kit (iOS, Material 3, Simple Design System) | Orang bisa mulai tanpa menggambar dari nol | Panel aset dengan starter kit buatan sendiri. UI kit pihak lain perlu dicek lisensinya dulu | 2.12, 2.15 |
| **Tools:** satu daftar untuk plugin, efek, dan alat AI, dengan pencarian dan kategori | Fitur tambahan gampang ditemukan tanpa memenuhi toolbar | Panel Semua alat sudah ada (1.52). Berikutnya bokeh, moiré, liquid metal; plugin pihak ketiga belakangan | 8.02, 8.03, 8.04 |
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
| Tempat layer baru, pindah ke frame | `src/design/model/place.ts`, `src/design/spot.ts` |
| Warna di belakang layer, kontras teks | `src/design/model/backdrop.ts` |
| Gaya awal layer baru, versi mobile, ikon | `defaults.ts`, `mobile.ts`, `iconLayer.ts` di folder `model` |
| Isian yang belum tersimpan saat pilihan berganti | `src/design/ui/pending.ts` (dipanggil lewat `editor.beforeSelect`) |
| Ekspor dengan tautan | `convex/designExports.ts`, `src/design/ui/SavedExports.tsx` |
| Jalur edit, undo, dan perbaikan file rusak | `src/design/model/document.ts` (kelas `Edit`), `src/design/editorStore.ts` |
| Perintah (geser, resize, grup, boolean, mask) | `src/design/model/commands.ts` |
| Auto layout, komponen, varian, style, vector | `layout.ts`, `components.ts`, `variants.ts`, `styles.ts`, `vector.ts` di folder yang sama |
| Gaya per kata, crop, balik | `richText.ts`, `crop.ts`, `flip.ts` di folder yang sama |
| Kotak teks dan crop di canvas, bentuk huruf | `src/design/ui/TextBox.tsx`, `src/design/ui/crop.ts`, `src/design/engine/glyphs.ts` |
| Mask dan klip, bengkok, yang jadi gambar saat export | `runs.ts`, `warp.ts`, `fallback.ts` di folder yang sama |
| Efek, filter foto, repeat, lebar garis, paragraf | `effects.ts`, `adjust.ts`, `repeat.ts`, `widths.ts`, `paragraphs.ts` di folder yang sama |
| Tabel, grafik, QR, mockup, kisi foto, merek | `table.ts`, `charts.ts`, `qr.ts`, `mockups.ts`, `photoGrids.ts`, `brand.ts` di folder yang sama |
| Pustaka (template, bentuk, ikon, emoji, tekstur) | `src/design/ui/Library.tsx`, `src/design/libraryActions.ts`, `src/design/gallery.ts`; cara membuat isinya di `design/templates/README.md` |
| Export SVG, PDF, dan kode | `svgExport.ts`, `pdf.ts`, `codeExport.ts` di folder yang sama |
| Menggambar dengan CanvasKit | `src/design/engine/engine.ts` |
| Cabang | `convex/designBranches.ts`, `convex/storageUse.ts`, `src/design/model/merge.ts` (bandingkan dan gabung), `ui/BranchesDialog.tsx`. Cabang adalah desain biasa dengan `branchOf`, jadi edit bareng, versi, dan komentar ikut jalan. Backup ruang tidak membawa cabang Undo atas penggabungan memanggil `designBranches.unmerged` lewat `editor.adopt(..., tell)` |
| Import | `src/design/webImport.ts` (baca halaman web), `model/webLayers.ts` (jadi layer), `figmaImport.ts` (ambil dari Figma), `model/figmaLayers.ts` (jadi layer), `engine/svgImport.ts`, `ui/ImportDialog.tsx`. Yang tidak ikut dihitung dan disebutkan di akhir |
| Garis bercabang dan warna per area | `src/design/model/network.ts` (data dan hitungan), `bucket.ts` (ember cat). Bentuk biasa disimpan tanpa `network`; `paths` selalu ada untuk garis dan untuk versi editor yang lebih lama Titik bentuk dasar dibaca lewat `withPoints` (`model/commands.ts`); `setPaths` dan `setNetwork` yang mengubahnya jadi vektor |
| Mouse, pena, dan garis bantu | `src/design/ui/pointer.ts`, `pen.ts`, `drawOverlay.ts` |
| Panel dan teks dua bahasa | `src/design/ui/`, `src/design/words.ts` |
| Simpan lokal dan cloud | `src/design/files.ts`, `localDb.ts`, `cloud.ts`, `convex/designs.ts` |
| Edit bareng | `src/design/live.ts`, `src/design/model/patch.ts`, `convex/designLive.ts`; lihat [realtime-editing.md](./realtime-editing.md) |
| Izin desain dan link | `convex/designAccess.ts` |
| Efek foto yang berat | `src/design/engine/lenses.ts` + `lensWorker.ts` (bokeh dihitung di worker), `inBites` di `engine.ts` (tanpa kartu grafis dan saat ekspor: beberapa baris sekali jalan). Jangan tambah hitungan berat langsung di `PHOTO_SHADER`: itu diulang untuk tiap titik halftone |
| Antrean foto Wikimedia | `src/design/ui/photoQueue.ts`: paling banyak dua sekaligus, sesuai aturan mereka |
| Warna cetak | `src/design/model/icc.ts`, `src/design/engine/print.ts` |
| Tes | `tests/design-*.test.mjs`, `tests/convex/designs.test.ts` |

**Yang harus dijaga saat mengembangkan**
- Folder `model/` tidak boleh mengimpor CanvasKit, React, atau DOM, supaya tetap bisa dites dengan Node dan dipakai AI/MCP.
- Semua perubahan dokumen lewat `Edit`. Jangan mengubah layer langsung, karena undo dan simpan bergantung ke sana.
- Field baru di layer dibuat opsional, supaya file lama tetap terbuka. Perubahan yang merusak file lama harus menaikkan `SCHEMA_VERSION` dan menyediakan konversinya.
- Field tampilan baru perlu dicek di lima tempat: render, instance (`LOOKS` di `components.ts`), export SVG, export kode, dan panel.
- Efek atau isian baru yang tidak bisa ditulis di SVG/CSS/PDF didaftarkan di `fallback.ts`, supaya layer itu diekspor sebagai gambar dan disebut di catatan export.
- Pustaka dan alat berat dimuat saat dipakai (`import()`), jangan diimpor dari `actions.ts` atau `DesignEditor.tsx`.
- Ukur lagi kecepatan dengan ribuan layer setelah mengubah render, hit-test, atau `Edit`.
