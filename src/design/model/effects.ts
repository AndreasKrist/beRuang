import type { DesignNode, Effect, ProgressiveBlur } from './types.ts';

/* What the kinds of effects have in common, so the canvas and every export read them the same way. */

export type ShadeEffect = Extract<Effect, { color: string }>;
export type BlurEffect = Extract<Effect, { type: 'layer-blur' | 'background-blur' }>;
export type TextureEffect = Extract<Effect, { type: 'texture' }>;
export interface Shade { inner: boolean; color: string; opacity: number; x: number; y: number; blur: number; spread: number }

export const isShade = (e: Effect): e is ShadeEffect => 'color' in e;
export const isBlur = (e: Effect): e is BlurEffect => e.type === 'layer-blur' || e.type === 'background-blur';
export const isTexture = (e: Effect): e is TextureEffect => e.type === 'texture';

/** A glow is a shadow that stays where the layer is. */
export const shadeOf = (e: ShadeEffect): Shade => ({
  inner: e.type === 'inner-glow' || e.type === 'inner-shadow', color: e.color, opacity: e.opacity, blur: e.blur,
  ...('spread' in e ? { x: 0, y: 0, spread: e.spread } : { x: e.x, y: e.y, spread: 0 }),
});

export const shadesOf = (n: Pick<DesignNode, 'effects'>): Shade[] => n.effects.filter((e) => e.visible).filter(isShade).map(shadeOf);

/** Even blur, all of it together. Blur that grows across the layer is not in here. */
export const evenBlur = (n: Pick<DesignNode, 'effects'>, type: BlurEffect['type']): number =>
  n.effects.reduce((sum, e) => (e.visible && e.type === type && !(e as BlurEffect).progressive ? sum + (e as BlurEffect).blur : sum), 0);

export const progressiveBlur = (n: Pick<DesignNode, 'effects'>, type: BlurEffect['type']): (BlurEffect & { progressive: ProgressiveBlur }) | undefined =>
  n.effects.find((e): e is BlurEffect & { progressive: ProgressiveBlur } => e.visible && e.type === type && !!(e as BlurEffect).progressive && (e as BlurEffect).blur > 0);

export const textureOf = (n: Pick<DesignNode, 'effects'>): TextureEffect | undefined => n.effects.find((e): e is TextureEffect => e.visible && e.type === 'texture' && e.amount > 0 && e.opacity > 0);

/** Effects SVG and CSS have no words for. Such a layer goes into the file as a picture, effects and all. */
export const needsBaking = (n: Pick<DesignNode, 'effects'>): boolean => !!textureOf(n) || !!progressiveBlur(n, 'layer-blur');

/** Where the blur starts and is at its fullest, in the layer's own space. */
export function progressiveLine(n: Pick<DesignNode, 'width' | 'height'>, p: ProgressiveBlur): [number, number, number, number] {
  const a = (p.angle * Math.PI) / 180;
  const half = (Math.abs(n.width * Math.sin(a)) + Math.abs(n.height * Math.cos(a))) / 2;
  const at = (t: number): [number, number] => [n.width / 2 + Math.sin(a) * half * (t * 2 - 1), n.height / 2 - Math.cos(a) * half * (t * 2 - 1)];
  const [from, to] = [p.from, Math.max(p.to, p.from + 0.01)];
  return [...at(from), ...at(to)];
}
