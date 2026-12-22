/*
 * Ready-made frame sizes. `source` is the platform's own page, checked in December 2026; paper sizes are
 * at 96 px per inch, like the rest of the editor. Sizes change: check the page before changing a number.
 */

export type SizeGroup = 'social' | 'cover' | 'print' | 'slides' | 'screen' | 'wallpaper' | 'shop';
export interface FrameSize { id: string; group: SizeGroup; en: string; idn: string; width: number; height: number; source?: string; /** Words people may search for. */ find?: string; mm?: [number, number] }

const IG = 'https://help.instagram.com/1631821640426723';
const mm = (w: number, h: number) => ({ width: Math.round((w * 96) / 25.4), height: Math.round((h * 96) / 25.4), mm: [w, h] as [number, number] });

export const FRAME_SIZES: FrameSize[] = [
  { id: 'ig-post', group: 'social', en: 'Instagram post', idn: 'Post Instagram', width: 1080, height: 1080, source: IG, find: 'ig square feed kotak' },
  { id: 'ig-portrait', group: 'social', en: 'Instagram portrait 4:5', idn: 'Instagram potret 4:5', width: 1080, height: 1350, source: IG, find: 'ig feed tegak' },
  { id: 'ig-tall', group: 'social', en: 'Instagram portrait 3:4', idn: 'Instagram potret 3:4', width: 1080, height: 1440, source: 'https://help.instagram.com/1631821640426723/?helpref=related_articles', find: 'ig feed grid' },
  { id: 'ig-story', group: 'social', en: 'Instagram story', idn: 'Story Instagram', width: 1080, height: 1920, source: 'https://www.facebook.com/business/help/2222978001316177', find: 'ig cerita 9:16' },
  { id: 'ig-reel', group: 'social', en: 'Reel cover', idn: 'Sampul reel', width: 1080, height: 1920, source: 'https://help.instagram.com/1038071743007909', find: 'instagram ig 9:16 video' },
  { id: 'tiktok', group: 'social', en: 'TikTok video', idn: 'Video TikTok', width: 1080, height: 1920, source: 'https://ads.tiktok.com/help/article/video-ads-specifications', find: '9:16 vertical' },
  { id: 'pinterest', group: 'social', en: 'Pinterest pin', idn: 'Pin Pinterest', width: 1000, height: 1500, source: 'https://help.pinterest.com/en/business/article/pinterest-product-specs', find: '2:3' },
  { id: 'x-post', group: 'social', en: 'X post', idn: 'Post X', width: 1600, height: 900, source: 'https://help.x.com/en/using-x/posting-gifs-and-pictures', find: 'twitter tweet 16:9' },
  { id: 'yt-thumb', group: 'social', en: 'YouTube thumbnail', idn: 'Thumbnail YouTube', width: 1280, height: 720, source: 'https://support.google.com/google-ads/answer/13547298', find: 'yt video 16:9' },
  { id: 'yt-thumb-4k', group: 'social', en: 'YouTube thumbnail 4K', idn: 'Thumbnail YouTube 4K', width: 3840, height: 2160, source: 'https://support.google.com/youtube/answer/72431', find: 'yt video 16:9' },

  { id: 'yt-banner', group: 'cover', en: 'YouTube banner', idn: 'Banner YouTube', width: 2560, height: 1440, source: 'https://support.google.com/youtube/answer/10456525', find: 'yt channel art kanal header' },
  { id: 'fb-cover', group: 'cover', en: 'Facebook cover', idn: 'Sampul Facebook', width: 1702, height: 630, source: 'https://www.facebook.com/help/125379114252045', find: 'fb page header 851 315' },
  { id: 'li-banner', group: 'cover', en: 'LinkedIn banner', idn: 'Banner LinkedIn', width: 1584, height: 396, source: 'https://www.linkedin.com/help/linkedin/answer/a549049', find: 'profile header profil' },
  { id: 'li-page', group: 'cover', en: 'LinkedIn page cover', idn: 'Sampul halaman LinkedIn', width: 2256, height: 382, source: 'https://www.linkedin.com/help/linkedin/answer/a563309', find: 'company perusahaan 1128 191' },
  { id: 'x-header', group: 'cover', en: 'X header', idn: 'Header X', width: 1500, height: 500, source: 'https://help.x.com/en/managing-your-account/how-to-customize-your-profile', find: 'twitter banner profile profil' },

  { id: 'a3', group: 'print', en: 'A3 poster', idn: 'Poster A3', ...mm(297, 420), find: 'paper kertas' },
  { id: 'a4', group: 'print', en: 'A4', idn: 'A4', ...mm(210, 297), find: 'paper kertas document cv resume dokumen' },
  { id: 'a5', group: 'print', en: 'A5 flyer', idn: 'Flyer A5', ...mm(148, 210), find: 'paper kertas brosur leaflet' },
  { id: 'letter', group: 'print', en: 'Letter', idn: 'Letter', width: 816, height: 1056, mm: [215.9, 279.4], find: 'us paper kertas 8.5 11' },
  { id: 'business-card', group: 'print', en: 'Business card', idn: 'Kartu nama', ...mm(90, 55), find: 'name card' },
  { id: 'poster', group: 'print', en: 'Poster 50 × 70 cm', idn: 'Poster 50 × 70 cm', ...mm(500, 700), find: 'large besar' },
  { id: 'invitation', group: 'print', en: 'Invitation 5 × 7 in', idn: 'Undangan 5 × 7 inci', width: 480, height: 672, mm: [127, 177.8], find: 'wedding nikah card kartu' },

  { id: 'slide-169', group: 'slides', en: 'Presentation 16:9', idn: 'Presentasi 16:9', width: 1920, height: 1080, find: 'slide deck ppt' },
  { id: 'slide-43', group: 'slides', en: 'Presentation 4:3', idn: 'Presentasi 4:3', width: 1600, height: 1200, find: 'slide deck ppt' },

  { id: 'phone', group: 'screen', en: 'Phone', idn: 'Ponsel', width: 390, height: 844, find: 'mobile app hp iphone android aplikasi' },
  { id: 'tablet', group: 'screen', en: 'Tablet', idn: 'Tablet', width: 834, height: 1194, find: 'ipad app' },
  { id: 'desktop', group: 'screen', en: 'Desktop', idn: 'Desktop', width: 1440, height: 900, find: 'web website laptop situs' },

  { id: 'wall-phone', group: 'wallpaper', en: 'Phone wallpaper', idn: 'Wallpaper ponsel', width: 1440, height: 3200, find: 'hp background latar' },
  { id: 'wall-desktop', group: 'wallpaper', en: 'Desktop wallpaper', idn: 'Wallpaper desktop', width: 3840, height: 2160, find: '4k background latar' },

  { id: 'product', group: 'shop', en: 'Product photo', idn: 'Foto produk', width: 1600, height: 1600, source: 'https://seller-id.tokopedia.com/university/course?learning_id=5604117368456961&content_id=2694967646652161', find: 'marketplace shopee tokopedia tiktok shop toko jualan' },
  { id: 'shop-banner', group: 'shop', en: 'Shop banner', idn: 'Banner toko', width: 1200, height: 600, source: 'https://seller.shopee.co.id/edu/article/6918', find: 'shopee marketplace dekorasi' },
];

export const SIZE_GROUPS: SizeGroup[] = ['social', 'cover', 'print', 'slides', 'screen', 'wallpaper', 'shop'];

/** Sizes that match every word, in names of both languages, sizes and nicknames. */
export function findSizes(query: string): FrameSize[] {
  const words = query.toLowerCase().replace(/[×x*]/g, ' ').split(/\s+/).filter(Boolean);
  // "x" on its own is the platform, not a sign between two numbers.
  if (query.trim().toLowerCase() === 'x') return FRAME_SIZES.filter((s) => s.id.startsWith('x-'));
  return FRAME_SIZES.filter((s) => { const all = `${s.en} ${s.idn} ${s.find ?? ''} ${s.group} ${s.width} ${s.height}`.toLowerCase(); return words.every((w) => all.includes(w)); });
}
