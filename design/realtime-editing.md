# Mengedit desain bareng secara langsung

Roadmap 6.06 (edit bareng), 6.07 (kursor dan pilihan orang lain), 6.08 (undo milik sendiri). Rencananya ditulis 2026-12-23 sebelum dibuat, dan dibuat sesuai rencana hari itu juga.

**Kode:** `src/design/model/patch.ts` (perubahan), `src/design/live.ts` (`LiveSaver`), `src/utils/liveClient.ts` (query langsung), `src/design/ui/Peers.tsx` (kursor dan orang), `convex/designLive.ts`, `convex/designLog.ts`, `convex/designAccess.ts`. **Tes:** `tests/design-live.test.mjs`, `tests/convex/live.test.ts` (termasuk tiga orang yang mengubah apa saja secara acak), `tests/live/coedit.test.mjs` (dua akun, dua Chrome, backend Convex sungguhan di komputer ini).

## Tujuan
- Perubahan orang lain muncul dalam waktu kurang dari sedetik, tanpa memuat ulang.
- Kelihatan siapa yang ada di desain, di mana kursornya, dan apa yang dipilihnya.
- Dua orang mengubah layer yang sama tidak pernah merusak file, dan tidak ada kerja yang hilang diam-diam.
- Undo hanya membatalkan perubahan sendiri.
- Berlaku untuk pemilik, anggota ruang, dan tamu dari link yang boleh mengedit. Sendirian dan offline tetap jalan seperti biasa.

## Cara kerja

**Perubahan kecil, bukan seluruh file.** Editor sudah memakai ulang objek layer yang tidak berubah, jadi beda dua dokumen cepat ditemukan. Bedanya (`DocPatch`, di `model/patch.ts`) menyebut layer mana, kolom mana, dan nilai barunya: layer ditambah, layer dihapus, atau beberapa kolom diganti.

**Server memberi nomor urut.** Tiap `DocPatch` masuk ke tabel `designOps` dengan nomor berikutnya. Semua orang menerapkannya dalam urutan yang sama, jadi hasil akhirnya sama. Ini lebih sederhana daripada CRDT, tidak butuh library baru, dan cukup karena server selalu ada di tengah.

**Tiap editor menyimpan tiga hal:** versi server terakhir (`base` + nomornya), kiriman yang belum dijawab, dan perubahan yang belum dikirim. Saat perubahan orang lain datang: terapkan ke `base`, lalu pasang lagi kiriman dan perubahan sendiri di atasnya.

**File lengkap tetap disimpan** seperti sekarang (`designParts`), hanya lebih jarang, dan mencatat nomor terakhir yang sudah termasuk. Membuka desain = file lengkap + `designOps` sesudahnya. Perubahan yang sudah masuk file lengkap dihapus.

## Dua orang di layer yang sama

| Kejadian | Hasil |
|---|---|
| Kolom berbeda (satu geser, satu ganti warna) | Dua-duanya dipakai |
| Kolom sama | Yang sampai ke server terakhir dipakai |
| Satu menghapus, satu mengubah | Terhapus |
| Satu menghapus frame, satu memindahkan layer ke dalamnya | Layer itu pindah ke halaman, tidak ikut hilang |
| Dua frame saling dimasukkan ke satu sama lain | Lingkarannya diputus, satu kembali ke halaman |
| Mengetik di teks yang sama | Yang pertama mulai yang mengetik; yang lain melihat "{nama} sedang mengetik di sini" |

## Undo
Riwayat undo menyimpan keadaan dokumen. Supaya undo tidak membatalkan kerja orang lain, tiap keadaan mencatat perubahan orang lain mana yang belum dilihatnya. Saat undo dipakai, perubahan itu diterapkan dulu ke keadaan lama. Kalau orang lain sesudahnya mengubah kolom yang sama, nilainya tetap dipakai.

## Tabel dan fungsi Convex (`convex/designLive.ts`)
- `designLive`: nomor terakhir dan nomor yang sudah masuk file lengkap, per desain.
- `designOps`: perubahan, dengan pengirim. Maksimal 700 KB; yang lebih besar dikirim sebagai file lengkap.
- `designPeers`: satu baris per tab yang terbuka: nama, halaman, kursor, pilihan, teks yang sedang diketik. Kabar ini dikirim satu per satu (`tell` di `live.ts`): dua kabar sekaligus bisa sampai terbalik, dan yang lama lalu tertinggal. Pesan pamit saat tab ditutup melewati service worker (`addRoutes` di `public/sw.js`), karena Chrome membuangnya kalau service worker harus dibangunkan dulu.
- Semua fungsi memanggil `requireSessionUser`, lalu `reachDesign(..., 'edit')`. Mencabut akses langsung berlaku.
- Menghapus desain, akun, atau ruang ikut menghapus ketiganya. Cron membersihkan sisa tab yang mati.

**Kenapa bukan komponen `@convex-dev/presence`:** ia menggabungkan semua tab satu orang jadi satu baris dan menyarankan tidak mengirim kursor lewat sana. Di sini tiap tab punya kursor sendiri, dan izin link harus dicek di tiap pembacaan.

## Kecepatan dan biaya
- Sendirian: kirim tiap ±1,2 detik saat ada perubahan. Kabar "aku di sini" hanya tiap 2,5 menit, dan pilihan tidak dikirim; siapa pun yang masuk langsung diberi tahu (`see` di `live.ts`).
- Ada orang lain: kirim tiap ±0,2 detik. Kursor tiap 0,5 detik, dihaluskan dengan transisi CSS.
- File lengkap: setelah 1 menit diam, paling lama 5 menit, atau lebih cepat kalau sudah 150 perubahan atau 400 KB. Perubahannya sudah aman di `designOps`, jadi menunda tidak berisiko.
- Perubahan dibaca lagi dari nomor baru setelah 15 perubahan atau 8 KB.

**Batas Database I/O.** Paket Free Convex memberi 1 GB sebulan untuk semua project. Tanggal 24 Desember 2026 satu hari mengedit memakai 960 MB, karena gambar sampul (±40 KB) ada di baris `designs` yang dibaca di setiap perubahan, gerakan kursor, dan kabar. Aturannya sejak itu:
- **Baris `designs` harus tetap kecil.** Sampul ada di `designCovers`. Data besar yang baru masuk tabel sendiri.
- Fungsi yang dipanggil terus-menerus (`push`, `changes`, `here`, `people`) hanya membaca yang benar-benar perlu.
- `tests/live/usage.test.mjs` mengukur baca-tulis di backend sungguhan dan gagal kalau naik lagi. Terakhir: 20 perubahan sendirian dari 4,5 MB jadi ±0,16 MB, 20 detik berdua dari 12,1 MB jadi ±0,9 MB. Lihat rinciannya dengan `MEASURE=1`.
- WebSocket terputus: periksa lewat HTTPS tiap 2,5 detik.

## Urutan pengerjaan
1. `patch.ts`: beda, terapkan, perbaiki, dengan tes acak tiga orang yang harus selalu berakhir sama.
2. Undo milik sendiri di `editorStore.ts`.
3. Backend dan tesnya, termasuk izin.
4. `live.ts`: pengganti `DesignSaver` saat ada cloud.
5. Kursor, pilihan, daftar orang.
6. Dites dengan dua dan tiga browser sekaligus: offline lalu kembali, menghapus bareng, undo.

## Yang harus dijaga
- `save` tanpa `seq` (tab lama) ditolak selama masih ada perubahan yang belum masuk file lengkap. Kalau tidak, perubahan itu hilang.
- Semua yang membaca `designParts` juga harus menerapkan `ops`: pakai `assemble()`.
- Perbaikan di `heal()` harus memberi hasil yang sama di semua komputer: tidak boleh memakai waktu, angka acak, atau urutan yang bisa berbeda.
- Mengganti nama dari daftar dan mengirim draft offline memakai perubahan kecil juga (`sendMerged`), bukan file lengkap.
- Perubahan yang dikirim saat tab ditutup dicatat di `farewells`, supaya tidak dikirim lagi saat dibuka berikutnya.

## Yang belum
- Mengetik bareng di satu teks (butuh OT/CRDT khusus teks).
- Mengikuti layar orang lain, obrolan suara, dan orang yang hanya boleh melihat ikut melihat langsung.
