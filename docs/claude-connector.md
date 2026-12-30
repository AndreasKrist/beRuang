# beRuang di Claude (server MCP)

Claude membaca tugas, pikiran, link, dan file dari beRuang, menambah dan mengubah tugas, menyimpan pikiran, prompt, dan kartu Papan, menulis rencana hari, dan menyimpan rencana atau draf ke sebuah tugas. Claude tidak pernah menghapus, dan semua perubahannya bisa diurungkan. Semua pemikiran terjadi di akun Claude milik orangnya. Server beRuang hanya menjawab pertanyaan data dan tidak pernah memanggil AI untuk fitur ini.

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
| `convex/claudeChanges.ts` | Satu-satunya jalan untuk mengubah: scope, izin per kemampuan, panggilan ganda, catatan perubahan |
| `convex/claudeTasks.ts` | Tool tugas |
| `convex/claudeThoughts.ts` | Pikiran baru, tambahan di akhir pikiran, prompt |
| `convex/claudeBoard.ts` | Kartu Papan |
| `convex/dayPlans.ts` | Rencana hari: menulis, mengurungkan, dan yang ditampilkan di Beranda |
| `convex/claudeActions.ts` | Mengurungkan, mengembalikan, Aktivitas, kabar untuk toast |
| `convex/claudeContext.ts` | "Tentang aku", brief per ruang, dan usulan Claude untuk keduanya |
| `convex/taskNotes.ts` | Catatan dari Claude: tambah, hapus, pulihkan |
| `src/utils/claudeMay.ts` | Daftar kemampuan dan nilai awalnya |
| `src/utils/claudePrompt.ts` | Semua prompt, untuk tombol di app dan untuk menu Claude |
| `src/components/AskClaude.tsx` | Tombol dan menu "Start with Claude" di semua tempat |
| `src/components/DayPlanCard.tsx` | Kartu "Rencana hari ini" di Beranda |
| `src/utils/taskMerge.ts` | Dua perubahan di tugas yang sama, dipakai app dan server |
| `src/components/ClaudeParts.tsx`, `ClaudeChanges.tsx`, `ClaudeContext.tsx`, `ClaudeSettingsCard.tsx` | Panel tugas, toast dan Aktivitas, kotak konteks dan kartu usulan, Settings |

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

- Scope `beruang.read`: `list_spaces`, `get_today`, `get_day_plan`, `get_week`, `list_tasks`, `get_task`, `list_thoughts`, `get_thought`, `list_board`, `search`, `get_file`, `get_context`, `list_prompts`.
- Scope `beruang.notes.write`: `add_task_note`.
- Scope `beruang.write`: tool di tabel ini.
- Prompt di menu Claude: `rencana_hari`, `apa_sekarang`, `siapkan_tugas`, `pecah_tugas`, `lanjutkan_tugas`, `prompt_claude_code`, `request_jadi_tugas`, `review_mingguan`.
- Resources, isinya sama dengan `get_context`: `beruang://context/me` dan `beruang://context/space/{space_id}`. Butuh token dan scope `beruang.read`. Tanpa subscriptions, karena Claude belum mendukungnya.

| Tool | Kemampuan di Settings | Anotasi |
|---|---|---|
| `create_tasks` (1 sampai 20) | Membuat tugas baru | menambah |
| `add_subtasks` | Mengubah tugas | menambah |
| `update_task`, `set_subtask_done` | Mengubah tugas | `destructiveHint` |
| `complete_task` | Menandai tugas selesai (awalnya mati) | `destructiveHint` |
| `create_thought`, `append_to_thought`, `save_prompt` | Membuat dan menambah pikiran | menambah |
| `add_board_card` | Menambah kartu Papan | menambah |
| `set_day_plan` | Menulis rencana hari | `destructiveHint` |
| `suggest_context_update` | Mengusulkan perubahan konteks | menambah |
| `undo_last_change` | selalu boleh | `destructiveHint` |

Aturan dan batasnya:

- Jawaban maksimal ±20.000 karakter (`get_thought` 45.000). Yang terlalu panjang dipotong mulai dari teks terpanjang.
- Halaman bisa berisi lebih sedikit dari `limit` dan tetap punya `next_cursor`: pembacaan berhenti di sekitar 90.000 karakter.
- Batas per koneksi: 120 permintaan per menit, 30 catatan per jam, 240 perubahan per jam. Satu tugas menampung 30 catatan yang belum dihapus.
- Hari dan jam mengikuti zona waktu email pagi kalau menyala, lalu browser yang memberi izin, lalu Asia/Jakarta.
- `get_file` hanya mengirim gambar sampai 1 MB. URL penyimpanan tidak pernah dikirim.
- Link Instagram, TikTok, dan YouTube membawa `video_note`: videonya tidak bisa ditonton, yang ada hanya judul, pembuat, dan caption yang tersimpan.
- Ruang yang dibagikan orang lain tidak terbaca. Foto yang ditaruh tamu di ruangmu juga tidak, karena itu milik mereka.

Tool baru wajib: lewat `requireMcpUser` dengan scope (yang mengubah: lewat `changes()` di `convex/claudeChanges.ts`), membaca hanya lewat index `ownerId`, tidak mengembalikan URL penyimpanan, ikut diukur di `tests/live/claude.test.mjs`, dan tidak memanggil AI di server. Token, kode, dan id permintaan hanya disimpan sebagai hash SHA-256.

## Izin

- **Scope.** Koneksi baru meminta ketiga scope. Koneksi dari sebelum `beruang.write` tetap jalan untuk semua yang lama. Tool perubahan menjawabnya dengan `isError` dan penjelasan, bukan 403, supaya koneksinya tidak terlihat rusak. `add_task_note` dengan koneksi yang hanya boleh membaca tetap 403.
- **Memperbarui izin.** Claude hanya meminta izin saat menyambung. Settings > Claude > Perbarui izin memutus koneksi lama dan membuka daftar connector di Claude.
- **Per kemampuan.** Sakelarnya di Settings, disimpan di `users.claudeMay`, diperiksa server di setiap perubahan, dan berlaku untuk semua koneksi.

## Perubahan dan mengurungkan

- Setiap perubahan menulis satu baris `claudeActions` per item, berisi hanya yang berubah. Kalimatnya dibuat app, karena bahasanya dua. Dibuang setelah 30 hari.
- `todos.updatedAt` adalah nomor versi. Mengurungkan hanya jalan kalau versinya masih yang ditinggalkan Claude. Kalau sudah diubah orangnya, item itu dibiarkan. Setelah diurungkan, versinya kembali ke yang lama, jadi perubahan Claude sebelumnya juga bisa diurungkan, mulai dari yang terbaru.
- Satu panggilan yang membuat banyak tugas (`batchId`) diurungkan sekaligus, kecuali tugas yang sudah diubah orangnya.
- Pikiran dan kartu tidak punya nomor versi, karena app sendiri menambahkan judul dan gambar link. Di sana `printOf` membandingkan isi yang bisa diubah orangnya.
- Mengurungkan pembuatan menghapus itemnya lewat jalur hapus biasa (`removeTask`, `removeThought`, `removeCard`). Isinya pindah ke `claudeRemoved`, jadi bisa dikembalikan selama 30 hari, dan daftar Aktivitas tidak ikut membacanya.
- Menyelesaikan tugas berulang membuat tugas berikutnya (`followRepeat`). Kalau diurungkan, tugas berikutnya ikut pergi selama belum disentuh.
- Panggilan yang persis sama dalam 2 menit tidak dikerjakan dua kali. `dedupe_key` di `create_tasks` dan `create_thought` mencegah item dobel selama itemnya masih ada. Yang disimpan hanya hash-nya.
- Toast memakai `claudeActions:news`: paling banyak lima baris, dan hanya untuk akun yang pernah menyambungkan Claude (`users.claudeSince`).

## Konteks: tentang aku dan brief ruang

- Orangnya menulis "Tentang aku" (maks 4.000 karakter) di Settings > Claude, dan brief tiap ruang (maks 6.000) di formulir ubah ruang. Tersimpan di `claudeContext`, terpisah dari query workspace. App hanya membacanya saat kotaknya terbuka.
- `spaces.brief` menyimpan 300 karakter pertamanya. Dari situ `has_brief` dan daftar brief dijawab tanpa membaca brief utuh.
- **Claude tidak bisa mengubah teks ini**, karena isinya membentuk cara Claude bekerja dan bisa jadi pintu masuk teks dari luar. `suggest_context_update` hanya membuat kartu usulan. Teksnya baru berubah lewat `claudeContext:decide`, saat orangnya menekan Terima. Paling banyak 10 usulan menunggu.
- Usulan yang mengganti satu bagian menyebut bagian itu persis. Kalau bagiannya sudah berubah saat diterima, tidak ada yang ditimpa.
- Dua tab: simpanan yang berangkat dari versi lama ditolak, dan kedua teksnya ditampilkan supaya orangnya memilih.
- Ruang dihapus: brief dan usulannya ikut. Belum ikut cadangan JSON.

## Sampai mana terakhir

Catatan berjenis `progress` menyimpan sampai mana pekerjaan dan langkah berikutnya. `get_task` menaruh yang terbaru paling atas (`last_progress`), dan tugasnya punya tombol "Lanjutkan dengan Claude". Catatan berjenis `prompt` punya tombol "Salin prompt".

## Rencana hari dan review mingguan

- **Rencana hari** tersimpan di `dayPlans`, satu baris per hari: maksimal 12 langkah, dengan jam dan tugas kalau ada. Claude hanya bisa menulis untuk hari ini atau besok. Tugas di dalamnya tidak berubah.
- Rencana baru menggantikan yang lama untuk hari itu. Yang lama disimpan di `claudeActions.before`, jadi mengurungkan mengembalikannya.
- Beranda meminta satu hari saja (`dayPlans:forDay`), dan hanya untuk akun yang pernah menyambungkan Claude. Mencentang di sana sama dengan mencentang tugasnya di tempat lain.
- "Hapus rencana" hanya menandainya (`removedAt`), jadi bisa diurungkan. Rencana dibuang 30 hari setelah harinya.
- **`get_week`** menjawab review mingguan sekaligus: selesai 7 hari terakhir (index `by_owner_doneAt`), terlambat, 7 hari ke depan, tugas terbuka yang tidak berubah lebih dari 14 hari (index `by_owner_done_updatedAt`), dan 10 pikiran terbaru. Tiap daftar ada batasnya dan bilang kalau masih ada lagi. Tugas yang dicentang sebelum `doneAt` ada tidak ikut terhitung selesai.

## Tombol yang membuka Claude

`AskClaude` menampilkan satu tombol, atau menu kalau pilihannya lebih dari satu. Prompt disalin dulu, lalu Claude terbuka sesuai pilihan "Buka Claude di". Kalau belum tersambung, muncul penjelasan dan tombol ke Settings.

| Tempat | Pilihan |
|---|---|
| Tugas | Lanjutkan (kalau ada progress), Siapkan, Pecah jadi langkah, Buat prompt Claude Code |
| Beranda | Rencanakan hariku, Apa sekarang?, Review minggu ini |
| Tugas satu ruang, dan formulir ubah ruang | Tanya Claude tentang ruang ini |
| Pikiran | Kembangkan ide ini, Jadikan tugas |
| Papan | Analisis moodboard ini |

Tombolnya tidak ada di ruang yang dibagikan orang lain, karena Claude tidak bisa membacanya.

## Claude Code

Settings > Claude > Pakai di Claude Code menampilkan perintahnya, dengan URL dari `mcpAuth:status`:

```powershell
claude mcp add --transport http beruang https://mcp.getberuang.com/mcp
```

Setelah itu ketik `/mcp` di Claude Code dan masuk. Tambahkan `--scope user` sebelum `beruang` supaya berlaku di semua proyek.

## Pikiran, prompt, dan kartu Papan

- **Pikiran.** `append_to_thought` hanya menambah di akhir, dengan baris `[Claude, 30 Des 2026]`. Teks yang sudah ada tidak bisa diganti.
- **Prompt** adalah pikiran dengan tag `prompt`. `thoughts.isPrompt` mengikuti tag itu, supaya `list_prompts` bisa memakai index. `promptFor` mencatat untuk apa. Pikiran yang diberi tag sebelum versi ini baru terlihat oleh Claude setelah disimpan sekali lagi; filter Prompt di app langsung menampilkannya.
- `save_prompt` dengan `task_id` menghubungkannya ke tugas, dan tugasnya menampilkan "Prompt untuk tugas ini".
- **Kartu.** Jenisnya `note`, `link`, dan `color`. Kartu baru ada di paling atas dan urutan yang diatur orangnya tetap.
- **Server tidak pernah membuka link dari Claude.** App yang mencari judul dan gambarnya, sekali, saat kartunya terlihat.

## Tab yang sedang terbuka

Dulu tab mengirim tugas utuh, jadi salinannya yang lebih lama menimpa perubahan Claude. Sekarang `upsertTodo` juga menerima `edit`: apa saja yang diubah di tab itu, serta isi catatan dan sub-tugas sebelum diubah. `mergeTask` menyimpan hanya itu, sisanya tetap seperti di server.

- Catatan: Claude hanya menambah di akhir. Tambahannya diletakkan di belakang yang sedang diketik.
- Pikiran: `upsertThought` menerima `bodyWas`, isi sebelum diubah di tab itu, dan tambahan Claude di akhir tetap ada.
- Sub-tugas digabung satu per satu.
- Isian yang sama diubah di dua tempat: yang diketik orangnya menang.
- Tab lama yang belum dimuat ulang masih mengirim tugas utuh.

## Yang dibaca dari database

Diukur `tests/live/claude.test.mjs` di akun berisi 300 pikiran (±2 KB), 150 tugas, 60 kartu, rata-rata 10 panggilan. Angkanya dicetak tiap tes itu jalan.

| Tool | KB dibaca per panggilan |
|---|---|
| `list_prompts`, 15 prompt | ±71 |
| `list_thoughts` | ±62 |
| `search` | ±25 |
| `get_today` | ±24 |
| `list_board` | ±18 |
| `get_task` | ±15 |
| `suggest_context_update` | ±13 (+2 ditulis) |
| `get_context` untuk satu ruang, `resources/read` | ±12 |
| `list_tasks` | ±10 |
| `get_thought` | ±4 |
| `list_spaces` | ±1 |
| `get_week` | ±52 |
| `get_day_plan`, 12 langkah | ±10 |
| `set_day_plan`, 12 langkah dengan tugas | ±24 (+10 ditulis) |
| `undo_last_change` | ±31 sampai 48 (+2 sampai 4 ditulis) |
| `add_board_card` | ±20 (+2,5 ditulis) |
| `append_to_thought` | ±6 (+4,5 ditulis) |
| `create_thought`, `save_prompt` | ±3 (+5 sampai 8 ditulis) |
| `create_tasks`, 3 tugas | ±2 sampai 7 (+8 ditulis) |
| `set_subtask_done`, `add_subtasks` | ±3 (+2,5 ditulis) |
| `update_task`, `complete_task` | ±2 (+2 ditulis) |
| Pemeriksaan token dan batas, tiap permintaan | ±1,5 (+0,3 ditulis) |

Kalau app terbuka, setiap perubahan juga membuatnya membaca ulang satu bagian daftar tugas (±50 sampai 77 KB di akun ini) dan kabar untuk toast (±4 KB).

Tes gagal di atas 90 KB. `list_prompts` dan `list_thoughts` paling mahal karena Convex membaca baris utuh walau yang dikirim hanya potongannya. Item baru pertama tiap hari jauh lebih mahal (±870 KB di akun ini): saat itu `countForNew` menghitung ulang untuk batas paket, juga kalau orangnya sendiri yang menambah.

## Catatan dari Claude

- Tersimpan di `taskNotes`, terpisah dari query workspace. Panel tugas memintanya saat dibuka. Daftar tugas hanya tahu jumlahnya, dari `todos.claudeNotes`.
- Hapus berarti ditandai. Bisa dipulihkan 30 hari dari panel yang sama, lalu dibuang cron.
- Tugas dihapus: catatannya ikut. Urungkan di aplikasi terjadi sebelum server menghapus apa pun, dan memulihkan cadangan (`restore`) mengembalikan catatannya selama 30 hari itu.
- Ukurannya dihitung ke penyimpanan akun (`ownedCounts`, jenis `taskNoteBytes`), termasuk yang sudah dihapus sampai benar-benar dibuang.
- Belum ikut cadangan JSON.

## Siapa yang boleh

Pemilik utama, akun uji, dan akun dengan `users.claudeConnector: true`. `false` menutupnya untuk siapa pun. Sakelar `claudeConnector` di `appSettings` membukanya untuk semua orang. Keduanya diubah dengan fungsi internal `mcpAuth:allow` (`{ email?, on }`, tanpa email berarti semua orang). Belum ada tombolnya di Admin Console.

## Tes lokal

Mencoba sendiri, dengan backend yang hanya ada di komputer ini dan hilang setelah Ctrl+C:

```powershell
node tests/play.mjs
```

Perintah itu menulis alamat beRuang dan alamat connector-nya. Semua akun di sana boleh menyambungkan Claude.

Tes otomatis:

```powershell
npx vitest run tests/convex/claude
```

```powershell
node --test tests/claude.test.mjs tests/task-merge.test.mjs
```

```powershell
node tests/run-browser.mjs live/claude
```

Dengan MCP Inspector:

1. Jalankan `node tests/play.mjs`. Jangan `npx convex dev`: dengan `.env.local` yang biasa, itu mengirim kode ke backend dev di cloud.
2. Buka aplikasinya dan buat akun.
3. `npx @modelcontextprotocol/inspector --transport http --server-url http://127.0.0.1:3211/mcp`
4. Nyalakan sambungannya. Halaman `/connect` terbuka dengan peringatan "aplikasi di komputermu sendiri". Tekan Izinkan.
5. Di Tools, jalankan `get_today`, lalu `add_task_note` dengan id tugas dari sana.
6. Buka tugas itu di beRuang: catatannya ada di "Dari Claude". Hapus, lalu Urungkan.
7. Jalankan `create_tasks`, `update_task`, lalu `undo_last_change` dengan beRuang tetap terbuka: label, toast, dan Settings > Claude > Aktivitas ikut berubah.

Lewat domain sendiri, dengan runtime Cloudflare yang asli (`npm run build` dulu):

1. `npx convex env set MCP_ORIGIN http://127.0.0.1:8788` di backend lokal.
2. `npx wrangler pages dev dist --port 8788 --ip 127.0.0.1 --binding MCP_HOST=127.0.0.1 --binding MCP_UPSTREAM=http://127.0.0.1:3211`
3. Pakai `http://127.0.0.1:8788/mcp` di Inspector.

Inspector menyimpan token di `~/.mcp-inspector` dan di penyimpanan kredensial sistem.

## Memutus

Settings > Claude > Putuskan. Berlaku di permintaan berikutnya.

## Langkah berikutnya

1. Protokol MCP 2026-07-28, untuk [elicitation](https://claude.com/docs/connectors/building/elicitation) (formulir konfirmasi di chat) dan [Skills over MCP](https://claude.com/docs/connectors/building/skills). Butuh `server/discover` dan tetap melayani versi lama.
2. [MCP App](https://claude.com/docs/connectors/building/mcp-apps/quickstart): daftar tugas dan papan yang bisa dipakai di dalam chat Claude.
3. Unggah dan unduh file lewat Claude. Masih eksperimental, dan host penyimpanannya harus disetujui.
4. Thumbnail link disalin ke penyimpanan sendiri, dan transkrip YouTube.
5. Ruang yang dibagikan orang lain, serta tool hapus atau arsip. Pencarian berdasarkan makna tidak, karena butuh AI di server.
6. Tombol di Admin Console untuk membuka fitur ini per orang, serta catatan dari Claude dan brief ruang di cadangan JSON.
