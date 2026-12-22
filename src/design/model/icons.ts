/** Icon sets that come with the editor. Each is one text file, fetched the first time somebody opens it. */
export type IconSet = 'lucide' | 'tabler' | 'phosphor';
/** Lucide and Tabler are drawn with a line on 24 x 24, Phosphor is filled on 256 x 256. */
export const ICON_SETS: Record<IconSet, { name: string; size: number; line: boolean; license: string }> = {
  lucide: { name: 'Lucide', size: 24, line: true, license: 'ISC' },
  tabler: { name: 'Tabler', size: 24, line: true, license: 'MIT' },
  phosphor: { name: 'Phosphor', size: 256, line: false, license: 'MIT' },
};
export interface IconEntry { name: string; words: string; d: string }

export const readIcons = (text: string): IconEntry[] => text.split('\n').filter(Boolean).map((l) => {
  const [name, words, d] = l.split('|');
  return { name, words, d };
});

/** The packages only know English, so everyday Indonesian words point at their English ones. */
const INDONESIAN: Record<string, string> = {
  hati: 'heart', cinta: 'heart love', suka: 'like heart', rumah: 'house home', orang: 'user person', pengguna: 'user', teman: 'users friends', surat: 'mail', email: 'mail', pesan: 'message chat', obrolan: 'chat message',
  telepon: 'phone', hp: 'smartphone mobile', ponsel: 'smartphone mobile', kamera: 'camera', foto: 'image photo camera', gambar: 'image picture', video: 'video', musik: 'music', lagu: 'music', suara: 'volume sound', putar: 'play', jeda: 'pause',
  panah: 'arrow', kanan: 'right', kiri: 'left', atas: 'up top', bawah: 'down bottom', cari: 'search', kaca: 'glass', pengaturan: 'settings', setelan: 'settings', kunci: 'lock key', gembok: 'lock', buku: 'book', pena: 'pen', pensil: 'pencil',
  bintang: 'star', matahari: 'sun', bulan: 'moon', awan: 'cloud', hujan: 'rain', salju: 'snow', api: 'flame fire', air: 'water droplet', daun: 'leaf', pohon: 'tree', bunga: 'flower', hewan: 'animal', kucing: 'cat', anjing: 'dog', burung: 'bird', ikan: 'fish', beruang: 'bear paw',
  mobil: 'car', motor: 'motorcycle motorbike', sepeda: 'bike', pesawat: 'plane', kereta: 'train', bus: 'bus', kapal: 'ship', peta: 'map', lokasi: 'map-pin location', jam: 'clock', waktu: 'clock time', kalender: 'calendar', tanggal: 'calendar date',
  belanja: 'shopping cart', keranjang: 'cart basket', toko: 'store shop', uang: 'money coin banknote', kartu: 'card', hadiah: 'gift', makanan: 'food utensils', makan: 'utensils food', minum: 'cup drink', kopi: 'coffee', teh: 'tea cup', kue: 'cake', roti: 'bread', nasi: 'rice bowl', pizza: 'pizza', buah: 'fruit apple',
  centang: 'check', silang: 'x cross', tambah: 'plus', kurang: 'minus', hapus: 'trash delete', edit: 'edit pencil', simpan: 'save', unduh: 'download', unggah: 'upload', bagikan: 'share', tautan: 'link', file: 'file', berkas: 'file folder', folder: 'folder',
  grafik: 'chart', diagram: 'chart', komputer: 'laptop monitor', layar: 'monitor screen', lampu: 'lightbulb lamp', ide: 'lightbulb idea', mata: 'eye', tangan: 'hand', senyum: 'smile', sedih: 'frown sad', wajah: 'face smile', dokter: 'stethoscope', obat: 'pill', rumahsakit: 'hospital', sekolah: 'school graduation', topi: 'hat cap', baju: 'shirt', sepatu: 'footprints shoe',
  bola: 'ball', olahraga: 'dumbbell sport', piala: 'trophy', mahkota: 'crown', bendera: 'flag', lonceng: 'bell', peringatan: 'alert warning', info: 'info', tanya: 'help question', perisai: 'shield', roket: 'rocket', dunia: 'globe world', internet: 'wifi globe', baterai: 'battery', listrik: 'zap electric', kilat: 'zap lightning', berlian: 'gem diamond',
};

/** English words an everyday Indonesian one stands for. */
export const englishWords = (word: string): string[] => INDONESIAN[word]?.split(' ') ?? [];

/** Names first, then the words that belong to an icon. Every word has to be found. */
export function searchIcons(icons: IconEntry[], query: string, most = 240): IconEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return icons.slice(0, most);
  const scored: { icon: IconEntry; score: number }[] = [];
  for (const icon of icons) {
    let score = 0;
    const all = words.every((w) => {
      const best = Math.max(...[w, ...englishWords(w)].map((v) => (icon.name === v ? 5 : icon.name.startsWith(v) ? 4 : icon.name.includes(v) ? 3 : ` ${icon.words} `.includes(` ${v} `) ? 2 : v.length > 2 && icon.words.includes(v) ? 1 : 0)));
      score += best;
      return best > 0;
    });
    if (all) scored.push({ icon, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.icon.name.length - b.icon.name.length).slice(0, most).map((s) => s.icon);
}
