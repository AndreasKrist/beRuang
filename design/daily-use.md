# Catatan, tugas, dan moodboard untuk dipakai tiap hari

Berlaku untuk bagian di luar editor desain. Editor desain dibekukan sejak 30 Des 2026.

## Kenapa datanya dibaca per bagian

Convex menagih setiap baris yang dibaca, dan satu query yang membaca seluruh akun jalan ulang di setiap simpan. Di akun uji (300 catatan ±2 KB, 150 tugas, 60 kartu, 20 coretan):

| | Sebelum | Sesudah |
|---|---|---|
| 20 perubahan di satu catatan | 17.497 KB | 772 KB |
| Mencentang 5 tugas | 4.344 KB | 253 KB |

- `convex/workspaceRows.ts`: satu query per jenis data, dengan rentang waktu pembuatan (`after`, `upTo`).
- `src/store/workspaceParts.ts`: memilih rentangnya, ±24 KB per bagian. Potongannya disimpan di perangkat. Potongan apa pun tetap lengkap kalau digabung, jadi potongan yang jelek hanya boros, tidak pernah menghilangkan data.
- Kunjungan pertama di perangkat baru membaca isi akun dua kali: sekali untuk tahu ukurannya, sekali per bagian.
- `getWorkspace` tetap ada untuk salinan lewat HTTPS saat koneksi live putus.
- **Biaya membuka aplikasi** belum berkurang: kalau cache Convex sudah kosong, membuka akun sebesar itu tetap membaca ±870 KB. Lihat langkah berikutnya.

## Perubahan yang belum terkirim

Simpan jalan setelah jeda ketik 1,5 detik, saat pindah ke kotak lain, dan saat tab ditutup. Isi yang sama dengan yang tersimpan tidak dikirim. Sampai server menjawab, perubahan dan item baru juga dicatat di perangkat, lalu dikirim di kunjungan berikutnya. Kalau catatannya sudah diubah di perangkat lain, versi yang belum terkirim menjadi catatan sendiri. Keluar dari akun menghapus catatan perangkat ini, sesudah mencoba mengirimnya.

## Tugas

- `src/utils/taskText.ts` hanya mengambil frasa yang jelas. Kata biasa tetap jadi judul ("olahraga pagi", "hotel 3 malam"). Jam tanpa keterangan: 1–6 berarti sore, 7–11 pagi.
- Nama hari berarti kemunculan berikutnya, tidak pernah hari ini; "Rabu ini" boleh hari ini.
- Tugas berulang: centang membuat yang berikutnya di server, membatalkan centang menghapusnya lagi kalau belum disentuh.
- Pengingat hanya saat aplikasi terbuka: pesan di aplikasi, plus notifikasi browser kalau diizinkan. Di Chrome Android hanya pesan di aplikasi, karena notifikasinya butuh service worker.

## Langkah berikutnya

1. **Web push** supaya pengingat datang saat aplikasi tertutup: service worker, kunci VAPID, tabel langganan per perangkat, dan pengirim terjadwal.
2. **Membuka aplikasi lebih hemat:** simpan salinan terakhir di perangkat dan minta hanya yang berubah, atau daftar catatan yang hanya membawa judul dan potongan awal.
3. Tugas di ruang orang lain belum masuk ke email pagi.
4. Pintasan ikon HP ("New thought", "New task") hanya berbahasa Inggris, karena manifest tidak bisa mengikuti bahasa akun.
