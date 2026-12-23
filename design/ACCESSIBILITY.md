# Aksesibilitas

Standar yang dipakai: WCAG 2.2 tingkat A dan AA. Bagian pertama dicek mesin setiap `npm test`. Bagian kedua hanya bisa dinilai orang, dan daftarnya cukup pendek untuk dijalankan sendiri.

## Sudah dicek otomatis

Di Chrome sungguhan, dengan axe-core dan dengan keyboard saja. Jalankan sendiri: `npm run test:a11y` (tanpa akun) dan `npm run test:live` (dengan akun, di backend lokal).

| Bagian | Yang dicek | File tes |
|---|---|---|
| Editor | Semua panel, pustaka, dan pengaturan tiap jenis layer; terang, gelap, layar kecil, Inggris, Indonesia | `tests/a11y/editor.test.mjs` |
| Jendela editor | Perintah cepat, semua alat, riwayat versi, bagikan, pratinjau, pemilih warna, desain baru, brand kit: fokus masuk, `Tab` berputar di dalam, `Esc` menutup, fokus kembali ke tombol asalnya | `tests/a11y/focus.test.mjs`, `tests/live/a11y.test.mjs` |
| Pohon layer | Panah, `Home`, `End`, `Shift` + panah, `Enter` ganti nama, `Spasi` sembunyikan; tiap baris menyebut urutan, tersembunyi, dan terkunci | `tests/a11y/focus.test.mjs` |
| Pengumuman | Pilihan, alat, hasil undo dan redo, "tidak ada yang bisa dibatalkan", gagal menyimpan, offline | `tests/a11y/focus.test.mjs` |
| Fokus kelihatan | Semua tempat berhenti `Tab` di editor terlihat dan berubah tampilannya | `tests/a11y/editor.test.mjs` |
| Dashboard | Beranda, delapan tampilan, pengaturan, cari, Tanya Beruang, bagikan ruang, panduan; dengan dan tanpa akun, desktop dan HP | `tests/a11y/app.test.mjs`, `tests/live/a11y.test.mjs` |
| Halaman bagikan | Mode Inspect, komentar, pratinjau, dan link yang sudah mati; desktop dan HP | `tests/live/a11y.test.mjs` |

Semua temuan axe dianggap gagal, bukan hanya yang serius.

**Belum dicek otomatis:** Admin Console, halaman depan (landing), dan Safari atau Firefox.

## Dicek dengan tangan (±20 menit)

Siapkan satu desain berisi satu frame dengan teks, kotak, dan foto. Matikan monitor atau tutup mata kalau berani: itu tes yang paling jujur.

### NVDA + Chrome (Windows)

Pasang NVDA (gratis, nvaccess.org), nyalakan dengan `Ctrl+Alt+N`, matikan dengan `Insert+Q`.

1. Buka editor dan tekan `F6` beberapa kali. **Harus terdengar:** alat, properti, daftar layer, canvas.
2. Di canvas tekan `Tab`, lalu `Enter`. **Harus terdengar:** nama layer dan "dipilih". Petunjuk tombol dibacakan sekali, tidak berulang.
3. Pindah ke daftar layer. `Panah bawah`, `Panah kanan`. **Harus terdengar:** nama, tingkat, "2 dari 5", terbuka atau tertutup.
4. Di daftar layer tekan `Spasi`, lalu `Enter`, ketik nama baru, `Enter`. **Harus terdengar:** "disembunyikan", kotak isian, lalu nama barunya.
5. Geser layer dengan panah, `Ctrl+Z`. **Harus terdengar:** "Dibatalkan: nama layer".
6. Buka Bagikan. `Tab` sampai berputar, lalu `Esc`. **Harus:** tidak pernah keluar dari jendela, dan kembali ke tombol Bagikan.
7. Klik dua kali teks di canvas (atau `Enter`) dan ketik. **Harus:** huruf yang diketik dibacakan.
8. Cabut internet, ubah sesuatu, tunggu 5 detik. **Harus terdengar:** offline, disimpan di perangkat ini.
9. Pilih sepuluh layer cepat-cepat dengan `Shift` + panah. **Harus:** hanya hasil akhirnya yang dibacakan.

### VoiceOver + Safari (Mac)

Nyalakan dengan `Cmd+F5`. `VO` = `Ctrl+Option`. Di Safari: Settings › Advanced › "Press Tab to highlight each item".

1. `VO+U` membuka rotor. **Harus ada:** satu judul tingkat 1, dan bagian halaman punya nama yang jelas.
2. Ulangi langkah 2 sampai 6 di atas. Kalau panah tidak sampai ke canvas atau pohon layer, tekan `VO+Shift+Panah bawah` dulu untuk masuk.
3. Halaman bagikan: ganti Inspect, Komentar, Pratinjau. **Harus terdengar:** mode mana yang aktif.
4. Pratinjau: `Panah kanan`. **Harus terdengar:** nama layar dan "layar 2 dari 4".

### Tanpa screen reader

1. Zoom browser 200%: tidak ada tombol yang hilang atau menumpuk.
2. Windows › Setelan › Aksesibilitas › Tema kontras: garis fokus dan layer terpilih tetap kelihatan.
3. "Kurangi gerakan" di sistem: tidak ada yang bergeser atau memudar.

**Kalau ada yang salah,** catat: langkah nomor berapa, apa yang terdengar, dan apa yang seharusnya. Itu cukup untuk membetulkannya.

## Yang belum bisa tanpa mouse

Menggambar garis bebas (pensil, kuas, pena, laso, pisau, gunting), menarik titik lengkungan, dan crop langsung di canvas. Crop punya slider di panel sebagai gantinya.

## Aturan untuk fitur baru

- Tombol berisi ikon saja memakai `IconButton`, yang mewajibkan `label`.
- Jendela baru memakai `useModal` (`src/design/ui/modal.ts`), panel kecil memakai `Popover`.
- Hasil yang hanya kelihatan di canvas diucapkan lewat `announce()` (`src/design/ui/announce.ts`).
- Tambahkan jendela barunya ke daftar di `tests/a11y/focus.test.mjs`.
