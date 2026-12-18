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
