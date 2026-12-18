export interface SharedPayload {
  url: string;
  title: string;
  extraText: string;
  sourceLabel: string;
}

export interface OfflineThoughtDraft {
  id: string;
  spaceId: string;
  body: string;
  sourceUrl?: string;
  sourceTitle?: string;
  tags: string[];
  needsThought: boolean;
  createdAt: number;
}

const PENDING_SHARE_KEY = 'beruang:pending-share-v1';
const CAPTURE_DRAFT_KEY = 'beruang:capture-draft-v1';
const OFFLINE_QUEUE_KEY = 'beruang:offline-thoughts-v1';

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"'`]+/i;

/**
 * Classifies a shared URL purely from its address (never relies on scraping Instagram/X).
 */
export function classifySourceUrl(rawUrl: string): string {
  if (!rawUrl?.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    const path = parsed.pathname.toLowerCase();

    if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
      if (path.includes('/reel/') || path.includes('/reels/')) return 'Instagram Reel';
      if (path.includes('/stories/')) return 'Instagram Story';
      return 'Instagram post';
    }
    if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com')) {
      return 'X post';
    }
    if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) {
      if (path.includes('/shorts/')) return 'YouTube Short';
      return 'YouTube video';
    }
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      return 'TikTok';
    }
    if (host === 'threads.net' || host === 'threads.com') {
      return 'Threads post';
    }
    if (host === 'reddit.com' || host === 'redd.it' || host.endsWith('.reddit.com')) {
      return 'Reddit post';
    }
    if (host === 'pinterest.com' || host === 'pin.it') {
      return 'Pinterest';
    }
    if (host === 'github.com') {
      return 'GitHub';
    }
    return host;
  } catch {
    return '';
  }
}

/**
 * Android Web Share Target usually sends the link inside `text` rather than `url`.
 * Extracts the URL from `url`, `text`, or `title` and keeps any remaining context cleanly.
 */
export function extractSharedPayload(params: {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}): SharedPayload | null {
  const rawUrl = (params.url ?? '').trim();
  const rawText = (params.text ?? '').trim();
  const rawTitle = (params.title ?? '').trim();

  if (!rawUrl && !rawText && !rawTitle) return null;

  let foundUrl = '';
  for (const candidate of [rawUrl, rawText, rawTitle]) {
    const match = URL_IN_TEXT_RE.exec(candidate);
    if (match) {
      foundUrl = match[0].replace(/[),.;!?]+$/, '');
      break;
    }
  }

  const strippedText = foundUrl ? rawText.replace(foundUrl, '').trim() : rawText;
  const cleanTitle = foundUrl && rawTitle === foundUrl ? '' : rawTitle;
  const sourceLabel = foundUrl ? classifySourceUrl(foundUrl) : '';

  return {
    url: foundUrl,
    title: cleanTitle,
    extraText: strippedText,
    sourceLabel,
  };
}

export function savePendingShare(payload: SharedPayload): void {
  try {
    localStorage.setItem(PENDING_SHARE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function readPendingShare(): SharedPayload | null {
  try {
    const raw = localStorage.getItem(PENDING_SHARE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SharedPayload;
    if (parsed && (parsed.url || parsed.extraText || parsed.title)) return parsed;
  } catch {
    // ignore
  }
  return null;
}

export function clearPendingShare(): void {
  try {
    localStorage.removeItem(PENDING_SHARE_KEY);
  } catch {
    // ignore
  }
}

export function saveCaptureDraft(draft: { url: string; body: string; tags: string[]; spaceId: string }): void {
  try {
    if (!draft.url.trim() && !draft.body.trim()) {
      localStorage.removeItem(CAPTURE_DRAFT_KEY);
      return;
    }
    localStorage.setItem(CAPTURE_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // ignore
  }
}

export function readCaptureDraft(): { url: string; body: string; tags: string[]; spaceId: string } | null {
  try {
    const raw = localStorage.getItem(CAPTURE_DRAFT_KEY);
    return raw ? (JSON.parse(raw) as { url: string; body: string; tags: string[]; spaceId: string }) : null;
  } catch {
    return null;
  }
}

export function clearCaptureDraft(): void {
  try {
    localStorage.removeItem(CAPTURE_DRAFT_KEY);
  } catch {
    // ignore
  }
}

export function queueOfflineThought(draft: OfflineThoughtDraft): OfflineThoughtDraft[] {
  const list = readOfflineThoughts();
  const next = [...list, draft];
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function readOfflineThoughts(): OfflineThoughtDraft[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as OfflineThoughtDraft[]) : [];
  } catch {
    return [];
  }
}

export function clearOfflineThoughts(): void {
  try {
    localStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch {
    // ignore
  }
}
