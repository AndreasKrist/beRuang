import { useEffect, useState } from 'react';

export type Language = 'en' | 'id';

const LANG_KEY = 'beruang:lang';
const langListeners = new Set<() => void>();

export function detectDefaultLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'id') return saved;
  } catch {
    // ignore
  }
  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('id')) {
    return 'id';
  }
  return 'en';
}

let currentLanguage: Language = detectDefaultLanguage();

export function getLanguage(): Language {
  return currentLanguage;
}

export function setLanguage(lang: Language): void {
  currentLanguage = lang;
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
  langListeners.forEach((fn) => fn());
}

export function useLanguage(): [Language, (lang: Language) => void] {
  const [lang, setLangState] = useState<Language>(currentLanguage);
  useEffect(() => {
    const listener = () => setLangState(currentLanguage);
    langListeners.add(listener);
    return () => {
      langListeners.delete(listener);
    };
  }, []);
  return [lang, setLanguage];
}

export const translations = {
  en: {
    // Navigation & views
    'nav.home': 'Home',
    'nav.canvas': 'Canvas',
    'nav.thoughts': 'Thoughts',
    'nav.board': 'Board',
    'nav.tasks': 'Tasks',
    'nav.map': 'Map',
    'nav.settings': 'Settings',
    'nav.spaces': 'Spaces',
    'nav.findOrAdd': 'Find or add',
    'nav.newSpace': 'New space',
    'nav.admin': 'Admin Console',

    // Bear lines
    'bear.afterShare': 'Ooh, what’d you think?',
    'bear.saved': 'Got it. I’ll keep this safe.',
    'bear.oldThought': 'Look what I dug up. Still think so?',
    'bear.waitingThought': 'You saved this, but not why. What clicked?',
    'bear.firstOpen': 'Hi! What’s something you thought about this week?',
    'bear.showShare': 'Next time something clicks, share it here.',
    'bear.emptyHome': 'Nothing dug up yet. What’s on your mind today?',
    'bear.emptyThoughts': 'Your head’s quiet here. Drop a line whenever something clicks.',
    'bear.emptyBoard': 'Collect colors, screenshots, and references you want to keep close.',
    'bear.emptyCanvas': 'Put thoughts, photos, and stickies anywhere to see how they connect.',
    'bear.emptyTasks': 'Nothing to do right now. Enjoy the quiet, or add a task above.',
    'bear.emptyMap': 'As you link thoughts, tasks, and cards, their map appears here.',

    // Thoughts
    'thoughts.title': 'Thoughts',
    'thoughts.quickPlaceholder': 'Catch a thought…',
    'thoughts.quickSave': 'Save',
    'thoughts.filterAll': 'All',
    'thoughts.filterSource': 'With source',
    'thoughts.filterNotes': 'Notes only',
    'thoughts.searchPlaceholder': 'Search thoughts, quotes, sources, or #tags…',
    'thoughts.newThought': 'New thought',
    'thoughts.titlePlaceholder': 'Title (optional)',
    'thoughts.bodyPlaceholder': 'What’d you think?',
    'thoughts.passageLabel': 'Quoted passage',
    'thoughts.passagePlaceholder': 'Exact words you’re quoting (kept apart from your own thought)…',
    'thoughts.sourceLabel': 'Source',
    'thoughts.sourceWho': 'Who said it?',
    'thoughts.sourceWhere': 'Where is it from? (book, reel, article…)',
    'thoughts.sourceUrl': 'Link (https://…)',
    'thoughts.addImage': 'Add image',
    'thoughts.addChecklist': 'Checklist',
    'thoughts.addPassage': 'Quote',
    'thoughts.addSource': 'Source',
    'thoughts.tags': 'Tags',
    'thoughts.links': 'Links',
    'thoughts.laterLines': 'Later lines',
    'thoughts.addLinePlaceholder': 'Add a line about what you think now…',
    'thoughts.addLineBtn': 'Add line',
    'thoughts.savedStatus': 'Saved',
    'thoughts.savingStatus': 'Saving…',
    'thoughts.putOnCanvas': 'Put on canvas',
    'thoughts.seeOnCanvas': 'See on canvas',
    'thoughts.waitingBadge': 'Waiting for your thought',
    'thoughts.pastedImageToast': 'Image added to your thought',
    'thoughts.deleteConfirm': 'Delete thought',
    'thoughts.migrationNotice': 'Moved {notes} notes and {quotes} quotes into {total} thoughts.',

    // Share / Quick capture (Phase 4)
    'capture.invalidLink': 'Enter a valid link, like example.com.',
    'capture.title': 'Catch a thought',
    'capture.save': 'Save thought',
    'capture.saveWithout': 'Save for later',
    'capture.linkPlaceholder': 'Paste a link',
    'capture.spaceLabel': 'Space',
    'capture.recentTags': 'Recent tags',
    'capture.offlineSaved': 'Saved on this phone. It’ll sync when you’re back online.',
    'capture.duplicateNotice': 'You already saved this link before. Want to add a new line to it?',
    'capture.addToExisting': 'Add line to existing thought',
    'capture.saveAsNew': 'Save as separate thought',
    'capture.signInFirst': 'Sign in to save your shared link — we’ll keep it ready for you.',
    'capture.backToApp': 'Done',
    'capture.cancel': 'Cancel',

    // Home (Phase 5)
    'home.greeting': 'Home',
    'home.addLine': 'Add a line',
    'home.connect': 'Connect',
    'home.anotherOne': 'Another one',
    'home.todayTasks': 'Today’s tasks',
    'home.latestThoughts': 'Latest thoughts',
    'home.connectTitle': 'Connect this thought',
    'home.connectSearch': 'Search another thought…',
    'home.connectWhy': 'Why do they connect? (optional)',
    'home.connectConfirm': 'Connect',
    'home.connectedToast': 'Connected! You can see it on the Map too.',
    'home.writeFirst': 'Write a thought',
    'home.openSpace': 'Open in space',

    // Onboarding (Phase 6)
    'onboarding.placeholder': 'Type one line that stayed with you…',
    'onboarding.saveFirst': 'Save my first thought',
    'onboarding.skip': 'Skip for now',
    'onboarding.continue': 'Go to Home',
    'onboarding.androidHint': 'Install beRuang from your browser menu (“Add to Home screen”), then pick beRuang whenever you tap Share in Instagram, X, YouTube, or Chrome.',
    'onboarding.iosHint': 'Tap the + button anywhere in beRuang and paste a link whenever something clicks.',
    'onboarding.desktopHint': 'Press Ctrl K (or Cmd K) from anywhere to catch a thought fast, or paste a screenshot with Ctrl V. Sign in with the same account on your phone too.',

    // Settings (Phase 7)
    'settings.title': 'Settings',
    'settings.profile': 'Profile',
    'settings.language': 'Language',
    'settings.langEn': 'English',
    'settings.langId': 'Bahasa Indonesia',
    'settings.appearance': 'Look',
    'settings.themeLight': 'Light',
    'settings.themeDark': 'Dark',
    'settings.themeSystem': 'Same as device',
    'settings.storage': 'Storage & images',
    'settings.storageUsed': '{used} of {max}',
    'settings.compressionSaved': 'Images: {before} made into {after}',
    'settings.imageQuality': 'Image quality',
    'settings.qualityBalanced': 'Balanced (recommended)',
    'settings.qualityBalancedHint': 'Crisp photos and sharp screenshot text, small files.',
    'settings.qualitySmaller': 'Smaller files',
    'settings.qualitySmallerHint': 'Fits more images into your storage.',
    'settings.qualityOriginal': 'Original',
    'settings.qualityOriginalHint': 'Keeps original files. Storage will fill up much faster.',
    'settings.yourImages': 'Your images (biggest first)',
    'settings.noImages': 'No uploaded images yet.',
    'settings.openImage': 'Open',
    'settings.deleteImage': 'Delete',
    'settings.dataAccount': 'Backup & account',
    'settings.backup': 'Back up',
    'settings.restore': 'Restore',
    'settings.signOut': 'Sign out',

    // Board palette (Phase 7)
    'board.extractPalette': 'Photo colors',
    'board.savePalette': 'Save as palette',
    'board.paletteSaved': 'Palette saved to Board',

    // Common
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.delete': 'Delete',
    'common.undo': 'Undo',
    'common.open': 'Open',
    'common.offline': 'Offline',
    'common.synced': 'Saved to your account',
    'common.local': 'Saved on this device',

    // Loading & recovery
    'load.opening': 'Opening your space…',
    'load.stillLoading': 'Still loading your space…',
    'load.takingLonger': 'Taking longer than usual to open your space.',
    'load.offlineTitle': 'You’re offline',
    'load.offlineAuthTitle': 'You appear to be offline.',
    'load.offlineHint': 'Reconnect to load your latest changes, or download your cached backup below.',
    'load.offlineAuthHint': 'Reconnect to open your account, or download your last saved copy below.',
    'load.recoveryHint': 'This is taking longer than expected. You can retry, download your cached copy, or sign out.',
    'load.recoveryAuthHint': 'Your data is safe. You can retry, download your last copy from this device, or sign out.',
    'load.tryAgain': 'Try again',
    'load.downloadData': 'Download my data',
    'load.signOut': 'Sign out',
    'load.cachedBanner': 'Showing your saved copy while reconnecting to the server…',
    'load.httpBanner': 'Live sync is reconnecting. Your space is loaded and safe.',
    'load.retrying': 'Reconnecting…',
    'load.retryNow': 'Retry now',
  },
  id: {
    // Navigation & views
    'nav.home': 'Beranda',
    'nav.canvas': 'Kanvas',
    'nav.thoughts': 'Pikiran',
    'nav.board': 'Papan',
    'nav.tasks': 'Tugas',
    'nav.map': 'Peta',
    'nav.settings': 'Pengaturan',
    'nav.spaces': 'Ruang',
    'nav.findOrAdd': 'Cari atau tambah',
    'nav.newSpace': 'Ruang baru',
    'nav.admin': 'Panel Admin',

    // Bear lines (casual, warm, natural Indonesian)
    'bear.afterShare': 'Ooh, menurutmu gimana?',
    'bear.saved': 'Oke, aku simpan ya.',
    'bear.oldThought': 'Lihat, aku nemu ini. Masih mikir gitu?',
    'bear.waitingThought': 'Kamu simpan ini, tapi belum bilang kenapa. Apa yang bikin klik?',
    'bear.firstOpen': 'Hai! Minggu ini kamu kepikiran apa?',
    'bear.showShare': 'Lain kali ada yang bikin klik, share ke sini ya.',
    'bear.emptyHome': 'Belum ada yang bisa aku gali. Lagi kepikiran apa hari ini?',
    'bear.emptyThoughts': 'Masih sepi nih. Tulis aja satu baris tiap ada yang bikin klik.',
    'bear.emptyBoard': 'Kumpulin warna, screenshot, sama referensi yang pengen kamu simpan.',
    'bear.emptyCanvas': 'Taruh pikiran, foto, dan catatan di mana aja biar kelihatan nyambungnya.',
    'bear.emptyTasks': 'Belum ada tugas. Santai dulu, atau tambah tugas di atas.',
    'bear.emptyMap': 'Nanti kalau pikiran, tugas, dan kartu sudah disambungkan, petanya muncul di sini.',

    // Thoughts
    'thoughts.title': 'Pikiran',
    'thoughts.quickPlaceholder': 'Tulis cepat apa yang lagi kepikiran…',
    'thoughts.quickSave': 'Simpan',
    'thoughts.filterAll': 'Semua',
    'thoughts.filterSource': 'Ada sumber',
    'thoughts.filterNotes': 'Catatan aja',
    'thoughts.searchPlaceholder': 'Cari pikiran, kutipan, sumber, atau #tag…',
    'thoughts.newThought': 'Pikiran baru',
    'thoughts.titlePlaceholder': 'Judul (opsional)',
    'thoughts.bodyPlaceholder': 'Menurutmu gimana?',
    'thoughts.passageLabel': 'Kutipan asli',
    'thoughts.passagePlaceholder': 'Kata-kata aslinya (selalu dipisah dari pikiranmu sendiri)…',
    'thoughts.sourceLabel': 'Sumber',
    'thoughts.sourceWho': 'Siapa yang bilang?',
    'thoughts.sourceWhere': 'Dari mana? (buku, reel, artikel…)',
    'thoughts.sourceUrl': 'Tautan (https://…)',
    'thoughts.addImage': 'Tambah gambar',
    'thoughts.addChecklist': 'Ceklis',
    'thoughts.addPassage': 'Kutipan',
    'thoughts.addSource': 'Sumber',
    'thoughts.tags': 'Tag',
    'thoughts.links': 'Tautan',
    'thoughts.laterLines': 'Catatan lanjutan',
    'thoughts.addLinePlaceholder': 'Tambah baris tentang pikiranmu sekarang…',
    'thoughts.addLineBtn': 'Tambah baris',
    'thoughts.savedStatus': 'Tersimpan',
    'thoughts.savingStatus': 'Menyimpan…',
    'thoughts.putOnCanvas': 'Taruh di kanvas',
    'thoughts.seeOnCanvas': 'Lihat di kanvas',
    'thoughts.waitingBadge': 'Belum ada catatanmu',
    'thoughts.pastedImageToast': 'Gambar ditambahkan ke pikiranmu',
    'thoughts.deleteConfirm': 'Hapus pikiran',
    'thoughts.migrationNotice': '{notes} catatan dan {quotes} kutipan dipindahkan jadi {total} pikiran.',

    // Share / Quick capture (Phase 4)
    'capture.invalidLink': 'Masukkan tautan yang valid, seperti example.com.',
    'capture.title': 'Tangkap pikiran',
    'capture.save': 'Simpan pikiran',
    'capture.saveWithout': 'Simpan dulu aja',
    'capture.linkPlaceholder': 'Tempel tautan',
    'capture.spaceLabel': 'Ruang',
    'capture.recentTags': 'Tag terakhir',
    'capture.offlineSaved': 'Disimpan di HP ini dulu. Nanti otomatis naik pas online lagi.',
    'capture.duplicateNotice': 'Link ini pernah kamu simpan sebelumnya. Mau tambah baris baru di situ aja?',
    'capture.addToExisting': 'Tambah ke pikiran lama',
    'capture.saveAsNew': 'Simpan terpisah',
    'capture.signInFirst': 'Masuk dulu buat simpan link yang kamu share — tenang, link-nya tetap aman.',
    'capture.backToApp': 'Selesai',
    'capture.cancel': 'Batal',

    // Home (Phase 5)
    'home.greeting': 'Beranda',
    'home.addLine': 'Tambah baris',
    'home.connect': 'Sambungkan',
    'home.anotherOne': 'Yang lain',
    'home.todayTasks': 'Tugas hari ini',
    'home.latestThoughts': 'Pikiran terbaru',
    'home.connectTitle': 'Sambungkan pikiran ini',
    'home.connectSearch': 'Cari pikiran lain…',
    'home.connectWhy': 'Kenapa nyambung? (opsional)',
    'home.connectConfirm': 'Sambungkan',
    'home.connectedToast': 'Tersambung! Bisa dilihat di Peta juga.',
    'home.writeFirst': 'Tulis pikiran',
    'home.openSpace': 'Buka di ruangnya',

    // Onboarding (Phase 6)
    'onboarding.placeholder': 'Tulis satu hal yang kepikiran minggu ini…',
    'onboarding.saveFirst': 'Simpan pikiran pertamaku',
    'onboarding.skip': 'Lewati dulu',
    'onboarding.continue': 'Masuk ke Beranda',
    'onboarding.androidHint': 'Install beRuang dari menu browser (“Tambahkan ke layar utama”), nanti beRuang muncul di menu Share Instagram, X, YouTube, dan Chrome.',
    'onboarding.iosHint': 'Ketuk tombol + di mana aja di beRuang lalu tempel link tiap ada yang bikin klik.',
    'onboarding.desktopHint': 'Tekan Ctrl K (atau Cmd K) di mana aja buat nyatet cepat, atau Ctrl V buat tempel screenshot. Login pakai akun yang sama di HP juga ya.',

    // Settings (Phase 7)
    'settings.title': 'Pengaturan',
    'settings.profile': 'Profil',
    'settings.language': 'Bahasa',
    'settings.langEn': 'English',
    'settings.langId': 'Bahasa Indonesia',
    'settings.appearance': 'Tampilan',
    'settings.themeLight': 'Terang',
    'settings.themeDark': 'Gelap',
    'settings.themeSystem': 'Ikut perangkat',
    'settings.storage': 'Penyimpanan & gambar',
    'settings.storageUsed': '{used} dari {max}',
    'settings.compressionSaved': 'Gambar: {before} diperkecil jadi {after}',
    'settings.imageQuality': 'Kualitas gambar',
    'settings.qualityBalanced': 'Seimbang (disarankan)',
    'settings.qualityBalancedHint': 'Foto tetap bagus, teks screenshot tetap tajam, ukuran kecil.',
    'settings.qualitySmaller': 'File lebih kecil',
    'settings.qualitySmallerHint': 'Muat lebih banyak gambar di penyimpanan.',
    'settings.qualityOriginal': 'Asli',
    'settings.qualityOriginalHint': 'Simpan file asli tanpa diperkecil. Penyimpanan bakal jauh lebih cepat penuh.',
    'settings.yourImages': 'Gambarmu (paling besar dulu)',
    'settings.noImages': 'Belum ada gambar yang diunggah.',
    'settings.openImage': 'Buka',
    'settings.deleteImage': 'Hapus',
    'settings.dataAccount': 'Cadangan & akun',
    'settings.backup': 'Cadangkan',
    'settings.restore': 'Pulihkan',
    'settings.signOut': 'Keluar',

    // Board palette (Phase 7)
    'board.extractPalette': 'Warna dari foto',
    'board.savePalette': 'Simpan jadi palet',
    'board.paletteSaved': 'Palet disimpan ke Papan',

    // Common
    'common.close': 'Tutup',
    'common.cancel': 'Batal',
    'common.save': 'Simpan',
    'common.delete': 'Hapus',
    'common.undo': 'Urungkan',
    'common.open': 'Buka',
    'common.offline': 'Offline',
    'common.synced': 'Tersimpan di akunmu',
    'common.local': 'Tersimpan di perangkat ini',

    // Loading & recovery
    'load.opening': 'Membuka ruangmu…',
    'load.stillLoading': 'Masih memuat ruangmu…',
    'load.takingLonger': 'Membuka ruangmu agak lebih lama dari biasanya.',
    'load.offlineTitle': 'Kamu sedang offline',
    'load.offlineAuthTitle': 'Sepertinya kamu sedang offline.',
    'load.offlineHint': 'Sambungkan kembali internet untuk memuat perubahan terbaru, atau unduh salinan cadangan di bawah.',
    'load.offlineAuthHint': 'Sambungkan kembali internet untuk membuka akunmu, atau unduh salinan terakhir di bawah.',
    'load.recoveryHint': 'Ini memakan waktu lebih lama dari biasanya. Kamu bisa coba lagi, unduh salinan tersimpan, atau keluar.',
    'load.recoveryAuthHint': 'Datamu aman. Kamu bisa coba lagi, unduh salinan terakhir dari perangkat ini, atau keluar.',
    'load.tryAgain': 'Coba lagi',
    'load.downloadData': 'Unduh dataku',
    'load.signOut': 'Keluar',
    'load.cachedBanner': 'Menampilkan salinan tersimpan (hanya baca) selagi menyambung ulang ke server…',
    'load.httpBanner': 'Sinkronisasi langsung sedang menyambung ulang. Ruangmu sudah dimuat dan aman.',
    'load.retrying': 'Menyambung ulang…',
    'load.retryNow': 'Coba lagi',
  },
} as const;

export type TranslationKey = keyof typeof translations.en;

export function t(key: TranslationKey, vars?: Record<string, string | number>, langOverride?: Language): string {
  const lang = langOverride ?? currentLanguage;
  let str: string = translations[lang]?.[key] ?? translations.en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return str;
}

export function useT() {
  const [lang] = useLanguage();
  return (key: TranslationKey, vars?: Record<string, string | number>) => t(key, vars, lang);
}
