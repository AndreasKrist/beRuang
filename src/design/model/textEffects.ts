import { newId, solid } from './document.ts';
import type { DesignNode, Effect, SolidPaint, TextFx, TextFxKind } from './types.ts';

/*
 * One-click looks for text. Each is nothing but fills, strokes and shadows, sized to the letters, so all of
 * it can be changed afterwards in the panels it lives in.
 */

export type TextEffect = 'none' | TextFxKind;
/** Effects that show the words in their own color. */
export const FX_OWN = new Set<TextEffect>(['shadow', 'lift', 'echo', 'glitch']);
/** Which colors of an effect can be changed, by what they do in it. */
export const FX_COLORS: Record<TextFxKind, ('line' | 'shade' | 'second')[]> = { shadow: ['shade'], lift: ['shade'], outline: ['line'], neon: ['shade'], echo: ['shade'], splice: ['second', 'line', 'shade'], glitch: ['shade', 'second'] };
export const TEXT_EFFECTS: TextEffect[] = ['none', 'shadow', 'lift', 'outline', 'neon', 'echo', 'splice', 'glitch'];

const mix = (hex: string, to: string, part: number): string => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - part) + parseInt(to.slice(i, i + 2), 16) * part).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** The pink of the example in the panel, for text too dark to give off light. */
export const NEON_GLOW = '#EC3D96';
const tooDark = (hex: string): boolean => Math.max(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))) < 150;

/** The color the text had before an effect changed it, as far as the layer still tells. */
function ownColor(n: DesignNode): string {
  if (n.fx) return n.fx.own.color;
  const fill = n.fills.find((p): p is SolidPaint => p.type === 'solid');
  const line = n.strokes.find((p): p is SolidPaint => p.type === 'solid' && p.visible);
  const glow = n.effects.filter((e): e is Extract<Effect, { color: string }> => e.type === 'drop-shadow' && e.x === 0 && e.y === 0);
  if (glow.length >= 3) return n.neonBase && glow[0].color === NEON_GLOW ? n.neonBase : glow[0].color;
  if (line && n.strokeWidth > 0 && (!fill?.visible || fill.color === '#FFFFFF')) return line.color;
  return fill?.color ?? '#16161A';
}

/** The colors an effect has right now, picked or not. */
export function fxColors(n: DesignNode): { line: string; shade: string; second: string } {
  const color = ownColor(n);
  const { kind, line, shade, second } = n.fx ?? {};
  const usual = { shadow: '#16161A', lift: '#16161A', outline: color, neon: tooDark(color) ? NEON_GLOW : color, echo: color, splice: mix(color, '#FFFFFF', 0.45), glitch: '#00D5E8' };
  return { line: line ?? color, shade: shade ?? (kind ? usual[kind] : color), second: second ?? (kind === 'splice' ? '#FFFFFF' : '#FF2E7E') };
}

/** Gives a text a look, or takes it off. `change` picks colors or a strength; the rest stays as it was. */
export function textEffect(n: DesignNode, kind: TextEffect, change: Partial<Omit<TextFx, 'kind'>> = {}): Pick<DesignNode, 'fills' | 'strokes' | 'strokeWidth' | 'effects' | 'neonBase' | 'fx'> {
  const s = n.textStyle!.fontSize;
  const first = n.fills.find((p): p is SolidPaint => p.type === 'solid');
  // With the named color it is linked to, when that is still the color of the words.
  const own: SolidPaint = change.own ?? n.fx?.own ?? (first && first.color === ownColor(n) ? { ...first, visible: true } : { ...solid(ownColor(n)), ...(first ? { id: first.id } : {}) } as SolidPaint);
  const kept = n.fx?.kind === kind ? n.fx : undefined;
  const fx: TextFx | undefined = kind === 'none' ? undefined : { ...kept, ...change, kind, own };
  const strength = fx?.size ?? 1;
  const px = (part: number) => Math.max(strength < 1 ? 0.5 : 1, Math.round(s * part * strength * 2) / 2);
  const { line, shade, second } = fxColors({ ...n, fx: fx ?? { kind: 'shadow', own } });
  const { color } = own;
  const shadow = (hex: string, x: number, y: number, blur: number, opacity = 1): Effect => ({ id: newId(), type: 'drop-shadow', visible: true, color: hex, opacity, x, y, blur });
  const others = n.effects.filter((e) => e.type !== 'drop-shadow');
  const paint = (hex: string, visible = true) => (n.fills.length && !first ? n.fills.map((p) => ({ ...p, visible })) : [hex === color ? { ...own, visible } : { ...solid(hex), id: own.id, visible }]);
  // A line in the color of the words follows the same named color.
  const stroke = (): SolidPaint => (line === color ? { ...own, id: newId(), visible: true } : solid(line) as SolidPaint);
  const look = (fills: DesignNode['fills'], effects: Effect[] = [], width = 0) =>
    ({ fills, strokes: width ? [stroke()] : [], strokeWidth: width, effects: [...others, ...effects], neonBase: undefined as string | undefined, fx });
  switch (kind) {
    case 'shadow': return look(paint(color), [shadow(shade, px(0.05), px(0.05), px(0.05), 0.45)]);
    case 'lift': return look(paint(color), [shadow(shade, 0, px(0.07), px(0.28), 0.5)]);
    case 'outline': return look(paint(color, false), [], px(0.03));
    case 'neon': {
      const lit = look(paint(mix(shade, '#FFFFFF', shade === color ? 0.82 : 0.92)), [shadow(shade, 0, 0, px(0.06), 0.9), shadow(shade, 0, 0, px(0.2), 0.8), shadow(shade, 0, 0, px(0.5), 0.6)]);
      // Remembered, so taking the effect off gives the dark text back, also in versions that don't know `fx`.
      return shade === color ? lit : { ...lit, neonBase: color };
    }
    case 'echo': return look(paint(color), [shadow(shade, px(0.06), px(0.06), 0, 0.45), shadow(shade, px(0.12), px(0.12), 0, 0.3)]);
    case 'splice': return look(paint(second), [shadow(shade, px(0.06), px(0.06), 0)], px(0.03));
    case 'glitch': return look(paint(color), [shadow(shade, -px(0.035), 0, 0, 0.9), shadow(second, px(0.07), 0, 0, 0.9)]);
    default: return look(paint(color));
  }
}

/** For a new effect: colors of the file instead of the ones that come with it, where there are any that suit. */
export function fileShade(n: DesignNode, kind: TextEffect, colors: string[]): Partial<TextFx> {
  if (kind !== 'splice' && kind !== 'echo' && kind !== 'glitch') return {};
  const light = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return { l: (r * 0.3 + g * 0.59 + b * 0.11) / 255, c: (Math.max(r, g, b) - Math.min(r, g, b)) / 255 }; };
  const own = light(ownColor(n));
  // Something with a color to it that isn't the color of the words again.
  const suits = colors.filter((c) => light(c).c > 0.25 && (Math.abs(light(c).l - own.l) > 0.12 || Math.abs(light(c).c - own.c) > 0.3));
  return suits.length ? { shade: suits[0], ...(kind === 'glitch' && suits[1] ? { second: suits[1] } : {}) } : {};
}
