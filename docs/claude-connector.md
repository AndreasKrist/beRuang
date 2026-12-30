# beRuang di Claude (server MCP)

Claude membaca tugas, pikiran, link, dan file dari beRuang, lalu menyimpan rencana atau draf ke sebuah tugas. Semua pemikiran terjadi di akun Claude milik orangnya. Server beRuang hanya menjawab pertanyaan data dan tidak pernah memanggil AI untuk fitur ini.

## Alamat

Yang dipasang di Claude: `https://mcp.getberuang.com/mcp`. Alamat lama di `CONVEX_SITE_URL` (`https://fiery-chinchilla-634.convex.site/mcp`) tetap jalan untuk sambungan yang sudah ada.

Servernya sendiri HTTP action Convex (`convex/http.ts`). Domain sendiri di Convex butuh paket Professional, jadi `mcp.getberuang.com` adalah proyek Cloudflare Pages yang sama dengan aplikasi: `functions/_mcpSite.js` meneruskan hanya alamat di bawah ini ke Convex, menyajikan ikon dan satu halaman kecil, dan menjawab 404 untuk sisanya. Aplikasi tidak pernah terbuka di sana, dan cookie tidak ikut diteruskan.

- **Dua alamat, satu server.** Perantaranya mengirim header `Beruang-Via: mcp`. `siteOf` (`convex/oauthRules.ts`) memilih alamat mana yang disebut di metadata dan di 401, karena Claude mencocokkannya dengan URL yang ditempel. Token berlaku di keduanya.
- **`MCP_ORIGIN`** di env Convex menyalakan alamat baru (`https://mcp.getberuang.com`, tanpa `/mcp`). Selama kosong, Settings menampilkan alamat Convex. Isi setelah domainnya benar-benar menjawab.
- **Batas percobaan.** Lewat perantara, Convex hanya melihat alamat Cloudflare. Header `Beruang-Client` membawa alamat orangnya. Siapa pun bisa memalsukannya langsung ke Convex, jadi alamat yang dilihat Convex tetap dihitung juga, dengan batas 10 kali lipat (`limitByNetwork`).
- **Ikon di Claude** tidak didokumentasikan Anthropic. Menurut laporan pengguna di [claude-ai-mcp#152](https://github.com/anthropics/claude-ai-mcp/issues/152), Claude memakai layanan favicon Google untuk dua bagian terakhir nama domain, jadi `getberuang.com`, dan mengabaikan `serverInfo.icons`. Karena itu `favicon.ico` ada di semua domain, juga `serverInfo.icons` kalau nanti dipakai.

| Alamat | Guna |
|---|---|
| `POST /mcp` | Server MCP. `GET` dan `DELETE` dijawab 405 |
| `/.well-known/oauth-protected-resource` (juga dengan `/mcp`) | RFC 9728. `resource` harus sama persis dengan URL yang ditempel di Claude |
| `/.well-known/oauth-authorization-server` | RFC 8414 |
| `/register`, `/authorize`, `/token`, `/revoke` | OAuth 2.1 |
| `<app>/connect?request=…` | Halaman izin, di aplikasi (`src/components/ConnectPage.tsx`) |

Settings mengambil URL connector dari server (`mcpAuth:status`), bukan dari env build. Tombol "Tambahkan ke Claude" (`addToClaudeUrl` di `src/utils/openClaude.ts`) memakai [link pemasangan resmi Anthropic](https://claude.com/docs/connectors/building/directory-vs-custom): formulirnya terbuka di claude.ai dengan nama dan URL sudah terisi, dan orangnya tetap menekan Add sendiri.

## Berkas

| Berkas | Isi |
|---|---|
| `functions/_mcpSite.js` | `mcp.getberuang.com`: meneruskan ke Convex, ikon, halaman kecil |
| `convex/oauthRules.ts` | Aturan tanpa database: alamat kembali, scope, PKCE, metadata, masa berlaku |
| `convex/oauth.ts` | Pendaftaran, izin, kode, token, pembersihan harian |
| `convex/mcpAuth.ts` | `requireMcpUser`, siapa yang boleh menyambung, daftar dan pemutusan koneksi |
| `convex/mcp.ts` | JSON-RPC, prompt, pemilihan tool |
| `convex/mcpTools.ts` | Nama, deskripsi, dan pemeriksaan argumen tool |
| `convex/mcpData.ts` | Semua pertanyaan baca |
| `convex/mcpText.ts` | Jawaban sebagai Markdown |
| `convex/taskNotes.ts` | Catatan dari Claude: tambah, hapus, pulihkan |
| `src/components/ClaudeParts.tsx`, `ClaudeSettingsCard.tsx` | Panel tugas dan Settings |

**Kenapa bukan SDK resmi:** `@modelcontextprotocol/sdk` 1.32.3 bisa dibundel, tetapi hasilnya 733 KB (173 KB gzip), dan pemeriksa skemanya (ajv) memakai `new Function`. Yang dibutuhkan hanya tujuh method tanpa sesi dan tanpa SSE. MCP Inspector resmi dipakai untuk memastikan handler ini cocok.

## Alur masuk

1. Request tanpa token dijawab 401 dengan `WWW-Authenticate` yang menunjuk ke metadata.
2. Claude mengenalkan diri: lewat dokumen (CIMD, `client_id` berupa URL di `claude.ai` atau `claude.com`, disimpan 24 jam) atau mendaftar (`/register`).
3. `/authorize` memeriksa client, alamat kembali, PKCE S256, scope, dan `resource`, lalu mengarahkan ke `/connect` dengan id acak saja.
4. Orangnya menekan Izinkan. Aplikasi mendapat URL kembali berisi kode dan berpindah ke sana.
5. `/token` menukar kode dengan access token dan refresh token.

| | Masa berlaku |
|---|---|
| Permintaan izin | 10 menit, sekali jawab |
| Kode | 5 menit, sekali pakai. Dipakai dua kali: koneksinya diakhiri |
| Access token | 1 jam |
| Refresh token | 60 hari sejak terakhir dipakai, diganti tiap dipakai. Yang lama dipakai lagi: koneksinya diakhiri |

Kode hanya bisa dikirim ke `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, atau `http://localhost` dan `http://127.0.0.1` dengan port apa pun.

Satu baris `mcpConnections` adalah satu keluarga token, jadi `mcpTokens` tidak punya kolom keluarga sendiri. Mengakhiri koneksi cukup mengisi `revokedAt`: setiap permintaan memeriksanya. Ganti atau reset kata sandi, "keluar dari semua perangkat" oleh admin, ganti email, dan penangguhan juga mengakhiri semua koneksi (`endSessions`).

## Tool

- Scope `beruang.read`: `list_spaces`, `get_today`, `list_tasks`, `get_task`, `list_thoughts`, `get_thought`, `list_board`, `search`, `get_file`.
- Scope `beruang.notes.write`: `add_task_note`, satu-satunya yang menulis.
- Prompt di menu Claude: `siapkan_tugas`, `apa_sekarang`.

Aturan dan batasnya:

- Jawaban maksimal ±20.000 karakter (`get_thought` 45.000). Yang terlalu panjang dipotong mulai dari teks terpanjang.
- Halaman bisa berisi lebih sedikit dari `limit` dan tetap punya `next_cursor`: pembacaan berhenti di sekitar 90.000 karakter.
- Batas per koneksi: 120 permintaan per menit, 30 catatan per jam. Satu tugas menampung 30 catatan yang belum dihapus.
- Hari dan jam mengikuti zona waktu email pagi kalau menyala, lalu browser yang memberi izin, lalu Asia/Jakarta.
- `get_file` hanya mengirim gambar sampai 1 MB. URL penyimpanan tidak pernah dikirim.
- Ruang yang dibagikan orang lain tidak terbaca. Foto yang ditaruh tamu di ruangmu juga tidak, karena itu milik mereka.

Tool baru wajib: lewat `requireMcpUser` dengan scope, membaca hanya lewat index `ownerId`, tidak mengembalikan URL penyimpanan, ikut diukur di `tests/live/claude.test.mjs`, dan tidak memanggil AI di server. Token, kode, dan id permintaan hanya disimpan sebagai hash SHA-256.

## Yang dibaca dari database

Diukur `tests/live/claude.test.mjs` di akun berisi 300 pikiran (±2 KB), 150 tugas, 60 kartu, rata-rata 10 panggilan. Angkanya dicetak tiap tes itu jalan.

| Tool | KB dibaca per panggilan |
|---|---|
| `list_thoughts` | ±62 |
| `search` | ±25 |
| `get_today` | ±24 |
| `list_board` | ±18 |
| `get_task` | ±15 |
| `list_tasks` | ±10 |
| `get_thought` | ±4 |
| `list_spaces` | ±1 |
| Pemeriksaan token dan batas, tiap permintaan | ±1,5 (+0,3 ditulis) |

Tes gagal di atas 90 KB. `list_thoughts` paling mahal karena Convex membaca baris utuh walau yang dikirim hanya potongannya.

## Catatan dari Claude

- Tersimpan di `taskNotes`, terpisah dari query workspace. Panel tugas memintanya saat dibuka. Daftar tugas hanya tahu jumlahnya, dari `todos.claudeNotes`.
- Hapus berarti ditandai. Bisa dipulihkan 30 hari dari panel yang sama, lalu dibuang cron.
- Tugas dihapus: catatannya ikut. Urungkan di aplikasi terjadi sebelum server menghapus apa pun, dan memulihkan cadangan (`restore`) mengembalikan catatannya selama 30 hari itu.
- Ukurannya dihitung ke penyimpanan akun (`ownedCounts`, jenis `taskNoteBytes`), termasuk yang sudah dihapus sampai benar-benar dibuang.
- Belum ikut cadangan JSON.

## Siapa yang boleh

Pemilik utama, akun uji, dan akun dengan `users.claudeConnector: true`. `false` menutupnya untuk siapa pun. Sakelar `claudeConnector` di `appSettings` membukanya untuk semua orang. Keduanya diubah dengan fungsi internal `mcpAuth:allow` (`{ email?, on }`, tanpa email berarti semua orang). Belum ada tombolnya di Admin Console.

## Tes lokal

```powershell
npx vitest run tests/convex/claude.test.ts
```

```powershell
node --test tests/claude.test.mjs
```

```powershell
node tests/run-browser.mjs live/claude
```

Dengan MCP Inspector:

1. Jalankan `npx convex dev` (backend lokal) dan `npm run dev`.
2. `npx convex env set APP_URL http://localhost:5173`, supaya halaman izin terbuka di aplikasi lokal.
3. Buka aplikasinya, buat akun, lalu izinkan akun itu dengan `mcpAuth:allow`.
4. `npx @modelcontextprotocol/inspector --transport http --server-url http://127.0.0.1:3211/mcp`
5. Nyalakan sambungannya. Halaman `/connect` terbuka dengan peringatan "aplikasi di komputermu sendiri". Tekan Izinkan.
6. Di Tools, jalankan `get_today`, lalu `add_task_note` dengan id tugas dari sana.
7. Buka tugas itu di beRuang: catatannya ada di "Dari Claude". Hapus, lalu Urungkan.

Lewat domain sendiri, dengan runtime Cloudflare yang asli (`npm run build` dulu):

1. `npx convex env set MCP_ORIGIN http://127.0.0.1:8788` di backend lokal.
2. `npx wrangler pages dev dist --port 8788 --ip 127.0.0.1 --binding MCP_HOST=127.0.0.1 --binding MCP_UPSTREAM=http://127.0.0.1:3211`
3. Pakai `http://127.0.0.1:8788/mcp` di Inspector.

Inspector menyimpan token di `~/.mcp-inspector` dan di penyimpanan kredensial sistem.

## Memutus

Settings > Claude > Putuskan. Berlaku di permintaan berikutnya.

## Langkah berikutnya

1. Ruang yang dibagikan orang lain.
2. Tahap 3: membuat dan mengubah tugas, dengan scope baru.
3. Tombol di Admin Console untuk membuka fitur ini per orang.
4. Catatan dari Claude di cadangan JSON.
