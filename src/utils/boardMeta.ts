export interface FontPairMeta {
  headingFont: string;
  bodyFont: string;
  sampleHeading?: string;
  sampleBody?: string;
}

export interface GradientMeta {
  css: string;
  stops: string[];
  angle: number;
}

export interface BeforeAfterMeta {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

export interface IconMeta {
  iconName: string;
  library?: string;
  svgCode?: string;
}

export interface UiSnippetMeta {
  whyItWorks: string;
}

export interface MotionMeta {
  durationNote?: string;
  sourceKind?: 'gif' | 'video' | 'url';
}

export type BoardMeta =
  | FontPairMeta
  | GradientMeta
  | BeforeAfterMeta
  | IconMeta
  | UiSnippetMeta
  | MotionMeta;

export function parseBoardMeta<T = Record<string, unknown>>(raw?: string): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

export function buildLinearGradientCss(angle: number, stops: string[]): string {
  const safeAngle = Math.max(0, Math.min(360, Math.round(angle)));
  const cleanStops = stops.filter((s) => /^#[0-9a-fA-F]{6}$/.test(s));
  const list = cleanStops.length >= 2 ? cleanStops : ['#2653F5', '#EC3D96'];
  return `linear-gradient(${safeAngle}deg, ${list.join(', ')})`;
}

const BUNDLED_FONT_ALIASES: Record<string, string> = {
  'bricolage grotesque': "'Bricolage Grotesque', 'Studio Display', system-ui, sans-serif",
  'studio display': "'Studio Display', 'Bricolage Grotesque', system-ui, sans-serif",
  'plus jakarta sans': "'Plus Jakarta Sans', 'Studio Sans', system-ui, sans-serif",
  'studio sans': "'Studio Sans', 'Plus Jakarta Sans', system-ui, sans-serif",
  caveat: "'Caveat', 'Studio Pen', cursive",
  'studio pen': "'Studio Pen', 'Caveat', cursive",
};

const loadedGoogleFonts = new Set<string>();

/** Ensures a custom Google Font chosen on a Font pair card is requested if not bundled locally. */
export function ensurePreviewFontLoaded(fontName?: string): void {
  if (typeof document === 'undefined' || !fontName) return;
  const clean = fontName.trim().replace(/^['"]|['"]$/g, '');
  if (!clean || clean.length > 60 || !/^[A-Za-z0-9 \-]+$/.test(clean)) return;
  const key = clean.toLowerCase();
  if (key in BUNDLED_FONT_ALIASES || /^(system-ui|sans-serif|serif|monospace|cursive|fantasy|arial|helvetica|georgia|times|inter)$/i.test(key)) {
    return;
  }
  if (loadedGoogleFonts.has(key)) return;
  loadedGoogleFonts.add(key);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(clean).replace(/%20/g, '+')}:wght@400;600;700;800&display=swap`;
  document.head.appendChild(link);
}

/** Resolves a safe CSS fontFamily stack for Font pair previews (never falling back to browser Times serif). */
export function resolvePreviewFontFamily(fontName: string | undefined, role: 'heading' | 'body'): string {
  const clean = (fontName || '').trim().replace(/^['"]|['"]$/g, '');
  const fallback = role === 'heading' ? 'var(--font-display)' : 'var(--font-body)';
  if (!clean) return fallback;
  const alias = BUNDLED_FONT_ALIASES[clean.toLowerCase()];
  if (alias) return alias;
  ensurePreviewFontLoaded(clean);
  const safe = clean.replace(/["'\\;]/g, '');
  return `'${safe}', ${fallback}`;
}
