export type CustomFontFormat = 'woff2' | 'ttf' | 'otf';

export interface CustomFontRecord {
  id: string;
  spaceId: string;
  family: string;
  format: CustomFontFormat;
  sizeBytes: number;
  url?: string;
  createdAt: number;
}

export const ALLOWED_FONT_FORMATS: readonly CustomFontFormat[] = ['woff2', 'ttf', 'otf'];
export const MAX_CUSTOM_FONT_BYTES = 5 * 1024 * 1024; // 5 MB hard cap

export const FONT_MIME_BY_FORMAT: Record<CustomFontFormat, string> = {
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

export const SAFE_FONT_DATA_URL_RE =
  /^data:(?:font\/(?:woff2|ttf|otf)|application\/(?:octet-stream|x-font-ttf|font-woff2|vnd\.ms-opentype));base64,([A-Za-z0-9+/]+=*)$/;

/** Extracts a clean font family name from a file name (e.g. `MyBrand_Display.woff2` -> `MyBrand Display`). */
export function deriveFontFamilyName(fileName: string): string {
  const base = fileName.replace(/^.*[/\\]/, '').replace(/\.(woff2|ttf|otf)$/i, '');
  const cleaned = base
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s.'&-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return cleaned || 'Custom Font';
}

/** The name shown for an uploaded font: the one inside the file, or else its file name. Never one that is already used. */
export function pickFontName(own: string | null, fromFile: string, taken: string[]): string {
  const clean = (own ?? '').replace(/[^\p{L}\p{N}\s.'&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 56);
  const base = /\p{L}/u.test(clean) ? clean : fromFile.slice(0, 56);
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return name;
}

/** Reads the first 4 bytes of a font file to confirm it is genuinely WOFF2, TrueType, or OpenType CFF. */
export function detectFontFormatFromBytes(bytes: Uint8Array): CustomFontFormat | null {
  if (bytes.length < 4) return null;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  // 'wOF2'
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x32) return 'woff2';
  // 'OTTO' (OpenType CFF)
  if (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) return 'otf';
  // 0x00010000 or 'true' (TrueType)
  if (
    (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) ||
    (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65)
  ) {
    return 'ttf';
  }
  return null;
}

/** Validates extension, size, and magic header before uploading a custom font. */
export function validateFontUpload(
  fileName: string,
  sizeBytes: number,
  headerBytes: Uint8Array,
  maxBytes = MAX_CUSTOM_FONT_BYTES,
): { ok: true; format: CustomFontFormat; family: string } | { ok: false; reason: 'invalid-type' | 'too-large' | 'invalid-header' } {
  const m = /\.(woff2|ttf|otf)$/i.exec(fileName.trim());
  if (!m) return { ok: false, reason: 'invalid-type' };
  const ext = m[1].toLowerCase() as CustomFontFormat;
  const limit = Math.min(MAX_CUSTOM_FONT_BYTES, Math.max(64 * 1024, maxBytes));
  if (sizeBytes <= 0 || sizeBytes > limit) return { ok: false, reason: 'too-large' };
  const detected = detectFontFormatFromBytes(headerBytes);
  if (!detected) return { ok: false, reason: 'invalid-header' };
  // Allow TTF magic inside .otf files (OpenType TrueType flavor) and vice versa only between ttf/otf
  if (ext === 'woff2' && detected !== 'woff2') return { ok: false, reason: 'invalid-header' };
  if (ext !== 'woff2' && detected === 'woff2') return { ok: false, reason: 'invalid-header' };
  return { ok: true, format: ext, family: deriveFontFamilyName(fileName) };
}
