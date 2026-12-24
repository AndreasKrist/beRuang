import { colorBehind } from './backdrop.ts';
import { contrastRatio } from './contrast.ts';
import { solid, type Edit } from './document.ts';
import { lookOf } from './styles.ts';
import type { DesignNode, SolidPaint, TextLook } from './types.ts';

/* What new layers look like: like the last one that was styled by hand, as long as it can be seen where it lands. */

export interface LastLooks {
  text?: { look: TextLook; textCase?: NonNullable<DesignNode['textStyle']>['textCase']; textStyleId?: string; fill?: SolidPaint };
  shape?: { fill: SolidPaint };
}

const INK = '#16161A';
const PAPER = '#FFFFFF';
export const SHAPE_FILL = '#D5CEBE';
/** Ink or paper, whichever stands out more. On a strong violet ink can just be told apart, and paper can be read. */
export const inkOn = (behind: string): string => ((contrastRatio(INK, behind)?.ratio ?? 9) >= (contrastRatio(PAPER, behind)?.ratio ?? 1) ? INK : PAPER);

const solidOf = (n: DesignNode): SolidPaint | undefined => {
  const top = n.fills.filter((f) => f.visible).at(-1);
  return top?.type === 'solid' ? top : undefined;
};

/** Remembers what was just changed about the look of a layer. Moving it or typing in it says nothing. */
export function learn(last: LastLooks, before: DesignNode | undefined, now: DesignNode | undefined): LastLooks {
  if (!before || !now || before === now || before.type !== now.type) return last;
  const fill = solidOf(now);
  if (now.type === 'text' && now.textStyle) {
    if (before.textStyle === now.textStyle && before.fills === now.fills && before.textStyleId === now.textStyleId) return last;
    return { ...last, text: { look: lookOf(now), textCase: now.textStyle.textCase, textStyleId: now.textStyleId, ...(fill ? { fill } : {}) } };
  }
  if (['rectangle', 'ellipse', 'polygon'].includes(now.type) && before.fills !== now.fills && fill) return { ...last, shape: { fill } };
  return last;
}

/** The first of these colors that stands out enough from what is behind it, or else the one that does best. */
function readable(options: SolidPaint[], behind: string, least: number): SolidPaint {
  const ratio = (p: SolidPaint) => contrastRatio(p.color, behind)?.ratio ?? 1;
  return options.find((p) => p.opacity > 0.3 && ratio(p) >= least) ?? [...options].sort((a, b) => ratio(b) - ratio(a))[0];
}

/**
 * Gives ready-made parts the type of the file: every text gets the named style that is closest in size and weight, as
 * long as there is one of about its size. Without named styles they keep the font they came with.
 */
export function dressWithStyles(edit: Edit, id: string): void {
  const styles = Object.values(edit.styles.texts);
  if (!styles.length) return;
  for (const n of [edit.nodes[id], ...edit.descendants(id)]) {
    if (n?.type !== 'text' || !n.textStyle || n.textStyleId || n.source) continue;
    const { fontSize, fontWeight } = n.textStyle;
    const off = (l: TextLook) => Math.abs(Math.log(l.fontSize / fontSize)) * 4 + Math.abs(l.fontWeight - fontWeight) / 400;
    const best = styles.reduce((a, b) => (off(b.look) < off(a.look) ? b : a));
    if (Math.abs(best.look.fontSize - fontSize) <= Math.max(2, fontSize * 0.2)) edit.patch(n.id, { textStyleId: best.id });
    else edit.patch(n.id, { textStyle: { ...n.textStyle, fontFamily: best.look.fontFamily } });
  }
}

/** Dresses a layer that was just put in. Frames stay white and lines stay ink, unless ink can't be seen there. */
export function dressNew(edit: Edit, id: string, last: LastLooks): void {
  const n = edit.nodes[id];
  if (!n || n.type === 'frame' || n.type === 'group') return;
  const { hex, doubt } = colorBehind(edit, id);
  const plain = (color: string) => solid(color) as SolidPaint;
  if (n.type === 'text') {
    const { look, textCase, textStyleId, fill } = last.text ?? {};
    if (look) edit.patch(id, { textStyle: { ...n.textStyle!, ...look, ...(textCase ? { textCase } : {}) }, ...(textStyleId && edit.styles.texts[textStyleId] ? { textStyleId } : {}) });
    const old = fill ? [{ ...fill, id: plain(INK).id }] : [];
    const { fontSize } = edit.nodes[id].textStyle!;
    // The last color again if it can be read here, or else what can be read best.
    edit.patch(id, { fills: [doubt === 'picture' ? old[0] ?? plain(INK) : readable([...old, plain(inkOn(hex))], hex, fontSize >= 24 ? 3 : 4.5)] });
    return;
  }
  if (n.type === 'line' || !n.fills.length) {
    if (n.strokes.length) edit.patch(id, { strokes: [readable([plain(INK), plain(PAPER)], hex, 1.6)] });
    return;
  }
  const old = last.shape ? [{ ...last.shape.fill, id: plain(INK).id }] : [];
  edit.patch(id, { fills: [readable([...old, plain(SHAPE_FILL), plain(INK)], hex, 1.15)] });
}
