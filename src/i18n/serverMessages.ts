/**
 * The server and the parts below the interface write their messages in English.
 * This is where they get their Indonesian text. `tests/i18n-messages.test.mjs`
 * reads the server's code and fails when a message is missing here.
 */
const PLAN = 'Kamu sudah mencapai batas paket';

const EXACT: Record<string, string> = {
  // Accounts
  'Your session ended. Please sign in again.': 'Sesimu sudah berakhir. Silakan masuk lagi.',
  'You don’t have permission to access that.': 'Kamu tidak punya izin untuk membuka itu.',
  'Password must be between 8 and 128 characters.': 'Kata sandi harus 8 sampai 128 karakter.',
  'That password is too easy to guess. Please choose another one.': 'Kata sandi itu terlalu mudah ditebak. Pilih yang lain.',
  'This person has to confirm their email before they can be an admin.': 'Orang ini harus mengonfirmasi emailnya dulu sebelum bisa jadi admin.',
  'Too many new accounts were created recently.': 'Terlalu banyak akun baru dibuat belakangan ini.',
  'Please enter a valid email address.': 'Masukkan alamat email yang benar.',
  'Too many signup attempts for this email.': 'Terlalu banyak percobaan mendaftar dengan email ini.',
  'We couldn’t create an account with that email. Try signing in, or use the Google button.': 'Akun dengan email itu tidak bisa dibuat. Coba masuk, atau pakai tombol Google.',
  'Wrong email or password. If you joined with Google, use the Google button.': 'Email atau kata sandi salah. Kalau kamu daftar lewat Google, pakai tombol Google.',
  'This account is suspended. Contact beRuang if you think that’s a mistake.': 'Akun ini sedang ditangguhkan. Hubungi beRuang kalau menurutmu ini keliru.',
  'Too many sign-in attempts.': 'Terlalu banyak percobaan masuk.',
  'Too many Google sign-in attempts.': 'Terlalu banyak percobaan masuk lewat Google.',
  'Invalid Google sign-in token.': 'Masuk lewat Google tidak berhasil. Coba lagi.',
  'Google Sign-In is not configured on the server yet.': 'Masuk lewat Google belum tersedia.',
  'Could not verify Google sign-in token.': 'Masuk lewat Google tidak bisa diperiksa. Coba lagi.',
  'Google sign-in verification failed.': 'Masuk lewat Google gagal diperiksa. Coba lagi.',
  'Google sign-in failed.': 'Masuk lewat Google tidak berhasil.',
  'Please enter a name.': 'Isi nama dulu.',
  'We just sent an email.': 'Kami baru saja mengirim email.',
  'We already sent a few emails.': 'Kami sudah mengirim beberapa email.',
  'A lot of emails are going out right now.': 'Sedang banyak email yang dikirim.',
  'Too many attempts.': 'Terlalu banyak percobaan.',
  'That time doesn’t look right.': 'Jam itu sepertinya salah.',
  'Emails aren’t available right now.': 'Email belum tersedia saat ini.',
  'Confirm your email first.': 'Konfirmasi emailmu dulu.',
  'User not found.': 'Pengguna tidak ditemukan.',
  // Saving and connection
  'That didn’t save. Please try again.': 'Belum tersimpan. Coba lagi.',
  'Could not save right now.': 'Belum bisa menyimpan sekarang.',
  'Could not load data': 'Data tidak bisa dimuat',
  'Could not reach server right now.': 'Belum bisa menghubungi server sekarang.',
  'Could not update setting': 'Pengaturan tidak bisa diubah',
  'Network error': 'Koneksi bermasalah',
  'Too many changes at once.': 'Terlalu banyak perubahan sekaligus.',
  'Starter workspace reset limit reached.': 'Batas mengatur ulang ruang awal sudah tercapai.',
  'Someone else updated this thought just now. Reload to see their version before saving.': 'Orang lain baru saja mengubah pikiran ini. Muat ulang untuk melihat versinya sebelum menyimpan.',
  // Spaces, links and cards
  'Space not found.': 'Ruang tidak ditemukan.',
  'You do not have access to this space.': 'Kamu tidak punya akses ke ruang ini.',
  'Only the space owner can manage sharing.': 'Hanya pemilik ruang yang bisa mengatur pembagian.',
  'This invite link is expired or has been turned off.': 'Tautan undangan ini sudah kedaluwarsa atau dimatikan.',
  'That link is too long to save.': 'Tautan itu terlalu panjang untuk disimpan.',
  'That link doesn’t look right. Check the address and try again.': 'Tautan itu sepertinya salah. Cek alamatnya lalu coba lagi.',
  'Links must start with https:// or http://.': 'Tautan harus diawali https:// atau http://.',
  'Invalid ink color.': 'Warna tinta tidak valid.',
  'Stroke is too long.': 'Goresannya terlalu panjang.',
  'Malformed stroke points.': 'Goresannya tidak bisa dibaca.',
  'Invalid stroke point count.': 'Goresannya tidak bisa disimpan.',
  'Invalid stroke coordinate.': 'Goresannya tidak bisa disimpan.',
  // Claude
  'Connecting Claude isn’t available for this account yet.': 'Menyambungkan Claude belum tersedia untuk akun ini.',
  'This request has expired. Start again in Claude.': 'Permintaan ini sudah kedaluwarsa. Mulai lagi dari Claude.',
  'This note is no longer there.': 'Catatan ini sudah tidak ada.',
  // Photos and files
  'The image could not be saved.': 'Gambar tidak bisa disimpan.',
  'That photo belongs to another account.': 'Foto itu milik akun lain.',
  'That image belongs to another account.': 'Gambar itu milik akun lain.',
  'Uploaded file not found.': 'File yang diunggah tidak ditemukan.',
  'Uploaded image not found.': 'Gambar yang diunggah tidak ditemukan.',
  'File not found.': 'File tidak ditemukan.',
  'You’ve added a lot of photos this hour.': 'Kamu sudah menambahkan banyak foto dalam satu jam ini.',
  'You’ve added a lot of images this hour.': 'Kamu sudah menambahkan banyak gambar dalam satu jam ini.',
  'Image upload to storage failed. Please try again.': 'Gambar gagal diunggah. Coba lagi.',
  'Image upload failed': 'Gambar gagal diunggah',
  'Failed to read image.': 'Gambar tidak bisa dibaca.',
  'Failed to read image': 'Gambar tidak bisa dibaca',
  'Could not initialize image compressor.': 'Gambar tidak bisa diperkecil di browser ini.',
  'Image compression failed.': 'Gambar gagal diperkecil.',
  // Backup
  'That backup is too large to restore (50 MB at most).': 'Cadangan itu terlalu besar untuk dipulihkan (maksimal 50 MB).',
  'That isn’t a beRuang backup. Choose the .json file you saved with Back up.': 'Itu bukan cadangan beRuang. Pilih file .json yang kamu simpan lewat Cadangkan.',
  // Recall
  'Question not found.': 'Pertanyaan tidak ditemukan.',
  'Write a question and an answer.': 'Tulis pertanyaan dan jawabannya.',
  'Keep the question and answer short.': 'Buat pertanyaan dan jawabannya singkat.',
  // Bear AI
  'Recap not found.': 'Ringkasan tidak ditemukan.',
  'Weekly AI recap is currently turned off by the studio owner.': 'Ringkasan mingguan AI sedang dimatikan oleh pemilik studio.',
  'Turn on AI features in Settings first.': 'Nyalakan fitur AI di Pengaturan dulu.',
  'You’ve reached your monthly AI recap limit.': 'Batas ringkasan AI bulananmu sudah tercapai.',
  'The studio’s shared monthly AI recap budget has been reached (this is not your personal limit).': 'Kapasitas ringkasan AI bersama bulan ini sudah habis (ini bukan batas pribadimu).',
  'Write at least 2 thoughts first so there’s enough to recap.': 'Tulis minimal 2 pikiran dulu supaya ada yang bisa diringkas.',
  'You’ve reached your monthly Bear AI message limit.': 'Batas pesan AI Beruang bulananmu sudah tercapai.',
  'The studio’s monthly Bear AI budget has been reached.': 'Kapasitas AI Beruang bersama bulan ini sudah habis.',
  'beRuang’s shared Bear AI capacity is full for now — this is not your personal limit.': 'Kapasitas AI Beruang bersama sedang penuh. Ini bukan batas pribadimu.',
  'This AI feature is currently turned off by the studio owner.': 'Fitur AI ini sedang dimatikan oleh pemilik studio.',
  'Gemini rate limit reached. Try again in a minute.': 'AI sedang sibuk. Coba lagi sebentar.',
  'Could not reach Gemini right now. Your studio still works normally.': 'AI belum bisa dihubungi sekarang. Studiomu tetap berfungsi normal.',
  'AI recap is not configured on the server right now.': 'Ringkasan AI belum tersedia sekarang.',
  'AI is not configured on the server right now.': 'AI belum tersedia sekarang.',
  'Bear had trouble shaping the recap just now. Please try again.': 'Beruang sedang kesulitan menyusun ringkasan. Coba lagi.',
  'Restricted test accounts keep their hard caps and cannot receive AI overrides.': 'Akun uji tetap memakai batasnya sendiri dan tidak bisa diberi tambahan AI.',
  'Bonus messages must be between 1 and 10,000.': 'Pesan tambahan harus antara 1 dan 10.000.',
  // Designs
  'Invalid design.': 'Desain tidak valid.',
  'Someone else is changing this design right now. Try again.': 'Orang lain sedang mengubah desain ini. Coba lagi.',
  'That branch is gone.': 'Cabang itu sudah tidak ada.',
  'Start a new branch from the main design.': 'Buat cabang baru dari desain utamanya.',
  'This design is too large for a branch.': 'Desain ini terlalu besar untuk dibuatkan cabang.',
  'A design can have 20 branches. Delete one that you no longer need.': 'Satu desain bisa punya 20 cabang. Hapus yang sudah tidak kamu perlukan.',
  'That design is gone.': 'Desain itu sudah tidak ada.',
  'That file is already in use.': 'File itu sudah dipakai.',
  'That file can’t be kept as an export.': 'File itu tidak bisa disimpan sebagai ekspor.',
  'An export can be 25 MB at most. Pick a smaller scale.': 'Satu ekspor paling besar 25 MB. Pilih skala yang lebih kecil.',
  'This design has 200 saved exports. Delete some you no longer need.': 'Desain ini sudah punya 200 ekspor tersimpan. Hapus yang tidak kamu perlukan lagi.',
  'That picture can’t be used.': 'Gambar itu tidak bisa dipakai.',
  'Design System tokens are too large.': 'Token sistem desain terlalu besar.',
  'Invalid design tokens payload.': 'Token desain tidak bisa dibaca.',
  'Invalid design tokens structure.': 'Token desain tidak bisa dibaca.',
  'Component library is too large.': 'Library komponen terlalu besar.',
  'Invalid component library payload.': 'Library komponen tidak bisa dibaca.',
  'Invalid component library structure.': 'Library komponen tidak bisa dibaca.',
  'This design snapshot is too large for version history.': 'Desain ini terlalu besar untuk riwayat versi.',
  'Comment cannot be empty.': 'Komentar tidak boleh kosong.',
  'Too many comments on this design.': 'Komentar di desain ini sudah terlalu banyak.',
  'Comment not found.': 'Komentar tidak ditemukan.',
  'Reply cannot be empty.': 'Balasan tidak boleh kosong.',
  'Design is too large to restore.': 'Desain terlalu besar untuk dipulihkan.',
  'Invalid template id.': 'Template tidak valid.',
  'This template is too large to save.': 'Template ini terlalu besar untuk disimpan.',
  'Template not found.': 'Template tidak ditemukan.',
  'Invalid font id.': 'Font tidak valid.',
  'Uploaded font file could not be found.': 'File font yang diunggah tidak ditemukan.',
  'That font file is already in use.': 'File font itu sudah dipakai.',
  'Font upload failed': 'Font gagal diunggah',
  'Font file is too large for your plan.': 'File font terlalu besar untuk paketmu.',
  'Only valid .woff2, .ttf, or .otf font files are supported.': 'Hanya file font .woff2, .ttf, atau .otf yang bisa dipakai.',
  'You’ve searched a lot just now.': 'Kamu baru saja banyak mencari.',
  'A lot of people are looking for photos right now.': 'Sedang banyak yang mencari foto.',
  'The photo search isn’t answering. Try again in a moment.': 'Pencarian foto sedang tidak merespons. Coba lagi sebentar.',
  'You can’t change this design any more. Your last changes are kept on this device.': 'Kamu tidak bisa mengubah desain ini lagi. Perubahan terakhirmu disimpan di perangkat ini.',
  'This link doesn’t allow that any more.': 'Tautan ini tidak mengizinkan itu lagi.',
  'You can only delete your own comments.': 'Kamu hanya bisa menghapus komentarmu sendiri.',
  'Cloud sync is required for public share links.': 'Masuk dulu untuk membuat link publik.',
};

const THINGS: Record<string, string> = {
  design: 'desain', designs: 'desain', 'design systems': 'sistem desain', 'design tokens per space': 'token desain per ruang',
  'library components per space': 'komponen library per ruang', templates: 'template', 'custom fonts': 'font sendiri', space: 'ruang', spaces: 'ruang',
  notes: 'catatan', tasks: 'tugas', cards: 'kartu', strokes: 'goresan', quotes: 'kutipan', connections: 'tautan', thoughts: 'pikiran',
};

const ADVICE: Record<string, string> = {
  'Delete some designs or upgrade your plan.': 'Hapus beberapa desain atau tingkatkan paketmu.',
  'Upgrade your plan to add more.': 'Tingkatkan paketmu untuk menambah lagi.',
  'Remove unused tokens or upgrade your plan.': 'Hapus token yang tidak dipakai atau tingkatkan paketmu.',
  'Remove unused components or upgrade your plan.': 'Hapus komponen yang tidak dipakai atau tingkatkan paketmu.',
  'Delete a template or upgrade your plan.': 'Hapus satu template atau tingkatkan paketmu.',
  'Remove an uploaded font or upgrade your plan.': 'Hapus satu font unggahan atau tingkatkan paketmu.',
  'Delete one to make room, or upgrade your plan.': 'Hapus satu supaya ada tempat, atau tingkatkan paketmu.',
  'Delete some to make room.': 'Hapus beberapa supaya ada tempat.',
};

const wait = (text: string) => text.replace(/ seconds?$/, ' detik').replace(/ minutes?$/, ' menit');
const planName = (name: string) => (name === 'Free' ? 'Gratis' : name);

type Rule = [RegExp, (...parts: string[]) => string | null];
const RULES: Rule[] = [
  [/^(.+) Try again in (.+ (?:seconds?|minutes?))\.$/s, (what, time) => {
    const first = translate(what);
    return first && `${first} Coba lagi dalam ${wait(time)}.`;
  }],
  [/^Too many wrong passwords\. Please wait (.+), then try again\.$/, (time) => `Terlalu banyak kata sandi yang salah. Tunggu ${wait(time)}, lalu coba lagi.`],
  [/^You’ve reached your (.+) plan limit of (\S+) (.+?)\. (.+)$/, (plan, count, things, advice) =>
    THINGS[things] && ADVICE[advice] ? `${PLAN} ${planName(plan)}: ${count} ${THINGS[things]}. ${ADVICE[advice]}` : null],
  [/^Your (.+) plan photo space is full(?: \((.+)\))?\. Delete a few photos, paste an image link, or upgrade your plan\.$/, (plan, detail) =>
    `Tempat foto paket ${planName(plan)} sudah penuh${detail ? ` (${detail.replace(' photos', ' foto').replace(' or ', ' atau ')})` : ''}. Hapus beberapa foto, tempel tautan gambar, atau tingkatkan paketmu.`],
  [/^Only WebP, PNG, JPG, or GIF images up to (\S+) KB are allowed on your (.+) plan\.$/, (size, plan) => `Paket ${planName(plan)} hanya menerima gambar WebP, PNG, JPG, atau GIF sampai ${size} KB.`],
  [/^Font file exceeds your (.+) plan file size limit \((\S+) KB\)\.$/, (plan, size) => `File font melebihi batas ukuran paket ${planName(plan)} (${size} KB).`],
  [/^You’ve reached your monthly AI recap limit \((.+)\)\.$/, (count) => `Batas ringkasan AI bulananmu sudah tercapai (${count}).`],
  [/^Test account rate limit reached \((\S+) changes\/min\)\.$/, (n) => `Batas akun uji tercapai (${n} perubahan/menit).`],
  [/^Test account hourly limit reached \((\S+) changes\/hour\)\.$/, (n) => `Batas akun uji per jam tercapai (${n} perubahan/jam).`],
  [/^Test account photo upload limit reached \((\S+) uploads\/hour\)\.$/, (n) => `Batas unggah foto akun uji tercapai (${n} unggahan/jam).`],
  [/^(.+) must be between (\S+) and (\S+)\.$/, (what, min, max) => `${what} harus antara ${min} dan ${max}.`],
  [/^Invalid .+\.$/, () => 'Ada bagian yang tidak valid. Coba lagi.'],
  [/^That image is (\S+) KB after compression, which is larger than your (\S+) KB per-image limit\. Try "Smaller files" in Settings\.$/, (size, max) =>
    `Gambar itu ${size} KB setelah diperkecil, lebih besar dari batasmu ${max} KB per gambar. Coba “File lebih kecil” di Pengaturan.`],
  [/^Not enough storage left \((\S+) MB limit\)\. Delete a few photos first — nothing else was changed\.$/, (max) =>
    `Penyimpanan tidak cukup (batas ${max} MB). Hapus beberapa foto dulu. Tidak ada yang berubah.`],
  [/^“(.+)” can’t be opened here\. Try a JPG, PNG, or WebP\.$/, (name) => `“${name}” tidak bisa dibuka di sini. Coba JPG, PNG, atau WebP.`],
  [/^\S+ timed out\.$/, () => 'Server terlalu lama menjawab. Coba lagi.'],
];

/** The Indonesian text for one of our English messages, or null when we don't know it. */
export function translate(message: string): string | null {
  if (EXACT[message]) return EXACT[message];
  for (const [pattern, make] of RULES) {
    const found = pattern.exec(message);
    const text = found && make(...found.slice(1));
    if (text) return text;
  }
  return null;
}
