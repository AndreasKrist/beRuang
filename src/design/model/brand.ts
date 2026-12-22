import type { SpaceComponentLibrary } from './library.ts';
import type { DesignTemplate } from './templates.ts';
import type { DesignStyles, TextLook } from './types.ts';
import { firstMode, sorted } from './styles.ts';

/*
 * The brand of a space. Colors and fonts are the space's design system; logos and brand templates are kept
 * next to the shared components, so everyone in the space has them and nothing new is needed on the server.
 */

/** `data` is SVG text, or a picture as a data: address. */
export interface BrandLogo { id: string; name: string; kind: 'svg' | 'image'; data: string }
export interface Brand { logos: BrandLogo[]; templates: DesignTemplate[] }

/** One logo, and everything together, in characters. The whole library may be 500,000. */
export const MOST_LOGO = 60_000;
export const MOST_BRAND = 260_000;

export const brandOf = (lib: SpaceComponentLibrary | null | undefined): Brand => ({ logos: lib?.brand?.logos ?? [], templates: lib?.brand?.templates ?? [] });
export const emptyLibrary = (): SpaceComponentLibrary => ({ version: 0, sourceDesignId: '', sourceDesignName: '', updatedAt: Date.now(), items: [] });
export const withBrand = (lib: SpaceComponentLibrary | null | undefined, brand: Brand): SpaceComponentLibrary => ({ ...(lib ?? emptyLibrary()), brand });
export const brandFits = (brand: Brand): boolean => JSON.stringify(brand).length <= MOST_BRAND;

/** Template pictures would take most of the room; the list draws a plain card without one. */
export const brandTemplate = (t: DesignTemplate): DesignTemplate => { const { preview, ...rest } = t; return preview && preview.length < 20_000 ? t : rest; };

export const brandColors = (s: DesignStyles | null | undefined): { id: string; name: string; hex: string }[] => (s && Object.keys(s.modes).length
  ? sorted(s.colors).map((c) => ({ id: c.id, name: c.name, hex: c.values[firstMode(s)] ?? '#000000' })) : []);

const HEADING = /^(heading|judul)$/i;
const BODY = /^(body|isi)$/i;
export function brandFonts(s: DesignStyles | null | undefined): { heading: TextLook | null; body: TextLook | null } {
  const texts = s ? sorted(s.texts) : [];
  return { heading: texts.find((t) => HEADING.test(t.name))?.look ?? null, body: texts.find((t) => BODY.test(t.name))?.look ?? null };
}
export const isBrandText = (name: string, which: 'heading' | 'body'): boolean => (which === 'heading' ? HEADING : BODY).test(name);
