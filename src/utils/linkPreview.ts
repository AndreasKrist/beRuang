export type SocialPlatform = 'youtube' | 'instagram' | 'tiktok' | 'x' | 'web';

export interface ParsedSocialEmbed {
  platform: SocialPlatform;
  label: string;
  embedUrl?: string;
  /** Instant thumbnail computable purely from URL (e.g. YouTube) without waiting for server fetch. */
  instantThumbnailUrl?: string;
  aspect: 'landscape' | 'portrait' | 'square' | 'card';
  canonicalUrl: string;
}

export interface LinkPreviewMetadata {
  title: string | null;
  thumbnailUrl: string | null;
  author: string | null;
  description: string | null;
}

/** Validates an external thumbnail URL: only public https:// URLs are allowed. */
export function safeExternalThumbUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || /^\d+\.\d+\.\d+\.\d+$/.test(h)) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function extractYouTubeId(u: URL): { id: string; isShort: boolean } | null {
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) return { id, isShort: false };
  }
  if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    const v = u.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return { id: v, isShort: false };
    const parts = u.pathname.split('/').filter(Boolean);
    if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
      if (/^[a-zA-Z0-9_-]{6,20}$/.test(parts[1])) {
        return { id: parts[1], isShort: parts[0] === 'shorts' };
      }
    }
  }
  return null;
}

function extractInstagramEmbed(u: URL): { embedUrl: string; aspect: 'portrait' | 'square'; label: string } | null {
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host !== 'instagram.com' && !host.endsWith('.instagram.com')) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  // Matches /reel/CODE, /reels/CODE, /p/CODE, /tv/CODE, or /{user}/reel/CODE
  let kindIdx = parts.findIndex((p) => p === 'reel' || p === 'reels' || p === 'p' || p === 'tv');
  if (kindIdx < 0 || !parts[kindIdx + 1]) return null;
  const rawKind = parts[kindIdx];
  const code = parts[kindIdx + 1];
  if (!/^[a-zA-Z0-9_-]{5,30}$/.test(code)) return null;
  const normalizedKind = rawKind === 'reels' ? 'reel' : rawKind;
  return {
    embedUrl: `https://www.instagram.com/${normalizedKind}/${code}/embed/`,
    aspect: normalizedKind === 'p' ? 'square' : 'portrait',
    label: normalizedKind === 'p' ? 'Instagram post' : 'Instagram Reel',
  };
}

function extractTikTokVideoId(u: URL): string | null {
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if (host !== 'tiktok.com' && !host.endsWith('.tiktok.com')) return null;
  const m = /\/video\/(\d{8,25})/.exec(u.pathname);
  return m ? m[1] : null;
}

export function parseSocialEmbed(rawUrl?: string | null): ParsedSocialEmbed | null {
  if (!rawUrl?.trim()) return null;
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;

  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');

  const yt = extractYouTubeId(u);
  if (yt) {
    return {
      platform: 'youtube',
      label: yt.isShort ? 'YouTube Short' : 'YouTube video',
      embedUrl: `https://www.youtube-nocookie.com/embed/${yt.id}`,
      instantThumbnailUrl: `https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg`,
      aspect: yt.isShort ? 'portrait' : 'landscape',
      canonicalUrl: u.toString(),
    };
  }

  const ig = extractInstagramEmbed(u);
  if (ig) {
    return {
      platform: 'instagram',
      label: ig.label,
      embedUrl: ig.embedUrl,
      aspect: ig.aspect,
      canonicalUrl: u.toString(),
    };
  }

  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    const vid = extractTikTokVideoId(u);
    return {
      platform: 'tiktok',
      label: 'TikTok',
      embedUrl: vid ? `https://www.tiktok.com/embed/v2/${vid}` : undefined,
      aspect: 'portrait',
      canonicalUrl: u.toString(),
    };
  }

  if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com')) {
    return {
      platform: 'x',
      label: 'X post',
      aspect: 'card',
      canonicalUrl: u.toString(),
    };
  }

  return {
    platform: 'web',
    label: host,
    aspect: 'landscape',
    canonicalUrl: u.toString(),
  };
}
