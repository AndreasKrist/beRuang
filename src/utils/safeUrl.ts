const SAFE_POSTER_RE = /^\/posters\/[a-z0-9-]+\.svg$/;
const SAFE_LANDING_ART_RE = /^\/landing\/[a-z0-9-]+\.(jpg|png|webp)$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(webp|png|jpeg|gif);base64,[a-zA-Z0-9+/=]+$/;

/** Allows ONLY http:// or https:// URLs — blocks javascript:, vbscript:, data: XSS */
export function safeHttpUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Allows ONLY safe image sources — explicitly blocks data:image/svg+xml and javascript: */
export function safeImageUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (SAFE_POSTER_RE.test(trimmed)) return trimmed;
  if (SAFE_LANDING_ART_RE.test(trimmed)) return trimmed;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed;
  return safeHttpUrl(trimmed);
}

/** Accepts what people actually type or paste: "site.com/page" as well as full addresses. */
export function readUrl(raw: string): string | undefined {
  const text = raw.trim();
  if (/\s/.test(text)) return undefined;
  if (/^https?:\/\//i.test(text)) return safeHttpUrl(text);
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}([/?#].*)?$/i.test(text) ? safeHttpUrl('https://' + text) : undefined;
}
