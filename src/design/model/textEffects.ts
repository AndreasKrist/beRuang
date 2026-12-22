import { newId, solid } from './document.ts';
import type { DesignNode, Effect, SolidPaint } from './types.ts';

/*
 * One-click looks for text. Each is nothing but fills, strokes and shadows, sized to the letters, so all of
 * it can be changed afterwards in the panels it lives in.
 */

export type TextEffect = 'none' | 'shadow' | 'lift' | 'outline' | 'neon' | 'echo' | 'splice' | 'glitch';
export const TEXT_EFFECTS: TextEffect[] = ['none', 'shadow', 'lift', 'outline', 'neon', 'echo', 'splice', 'glitch'];

const mix = (hex: string, to: string, part: number): string => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - part) + parseInt(to.slice(i, i + 2), 16) * part).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/** The color the text had before an effect changed it, as far as the layer still tells. */
function ownColor(n: DesignNode): string {
  const fill = n.fills.find((p): p is SolidPaint => p.type === 'solid');
  const line = n.strokes.find((p): p is SolidPaint => p.type === 'solid' && p.visible);
  const glow = n.effects.filter((e): e is Extract<Effect, { color: string }> => e.type === 'drop-shadow' && e.x === 0 && e.y === 0);
  if (glow.length >= 3) return glow[0].color;
  if (line && n.strokeWidth > 0 && (!fill?.visible || fill.color === '#FFFFFF')) return line.color;
  return fill?.color ?? '#16161A';
}

export function textEffect(n: DesignNode, kind: TextEffect): Pick<DesignNode, 'fills' | 'strokes' | 'strokeWidth' | 'effects'> {
  const s = n.textStyle!.fontSize;
  const px = (part: number) => Math.max(1, Math.round(s * part * 2) / 2);
  const color = ownColor(n);
  const shadow = (hex: string, x: number, y: number, blur: number, opacity = 1): Effect => ({ id: newId(), type: 'drop-shadow', visible: true, color: hex, opacity, x, y, blur });
  const others = n.effects.filter((e) => e.type !== 'drop-shadow');
  const first = n.fills.find((p) => p.type === 'solid');
  const paint = (hex: string, visible = true) => (n.fills.length && !first ? n.fills.map((p) => ({ ...p, visible })) : [{ ...solid(hex), ...(first ? { id: first.id } : {}), visible }]);
  const look = (fills: DesignNode['fills'], effects: Effect[] = [], line?: { color: string; width: number }) =>
    ({ fills, strokes: line ? [solid(line.color)] : [], strokeWidth: line?.width ?? 0, effects: [...others, ...effects] });
  switch (kind) {
    case 'shadow': return look(paint(color), [shadow('#16161A', px(0.05), px(0.05), px(0.05), 0.45)]);
    case 'lift': return look(paint(color), [shadow('#16161A', 0, px(0.07), px(0.28), 0.5)]);
    case 'outline': return look(paint(color, false), [], { color, width: px(0.03) });
    case 'neon': return look(paint(mix(color, '#FFFFFF', 0.82)), [shadow(color, 0, 0, px(0.06), 0.9), shadow(color, 0, 0, px(0.2), 0.8), shadow(color, 0, 0, px(0.5), 0.6)]);
    case 'echo': return look(paint(color), [shadow(color, px(0.06), px(0.06), 0, 0.45), shadow(color, px(0.12), px(0.12), 0, 0.3)]);
    case 'splice': return look(paint('#FFFFFF'), [shadow(mix(color, '#FFFFFF', 0.45), px(0.06), px(0.06), 0)], { color, width: px(0.03) });
    case 'glitch': return look(paint(color), [shadow('#00D5E8', -px(0.035), 0, 0, 0.9), shadow('#FF2E7E', px(0.07), 0, 0, 0.9)]);
    default: return look(paint(color));
  }
}
