import { parasOf } from './paragraphs.ts';
import { piecesOf, styleWith } from './richText.ts';
import { splitGraphemes } from './textPath.ts';
import type { Edit } from './document.ts';
import type { DesignNode, TextRunLook } from './types.ts';

/*
 * Vertical text: letters stay upright and stand under each other, lines become columns. The columns run from
 * the right, like in Japanese and Chinese, or from the left. Same as CSS `writing-mode` with upright letters.
 */

export const isVertical = (n: Pick<DesignNode, 'textStyle' | 'textPath'>): boolean => !!n.textStyle?.vertical && !n.textPath;

export interface Upright { text: string; /** Where it begins in the layer's text. */ start: number; look: TextRunLook; size: number; /** Middle of the letter. */ cx: number; /** Top of its square. */ y: number }

const SPACE = 0.5;

/** Where every letter goes. Without a size to its text the layer decides nothing: columns break only where typed. */
export function layoutVertical(n: DesignNode): { letters: Upright[]; width: number; height: number } {
  const s = n.textStyle!;
  const pieces = piecesOf(n);
  const room = n.textResize === 'auto-width' ? Infinity : Math.max(1, n.height);
  type Cell = Omit<Upright, 'cx' | 'y'> & { step: number };
  const columns: { cells: Cell[]; width: number; length: number; gap: number }[] = [];
  const close = (cells: Cell[], gap: number) => columns.push({
    cells, gap, width: Math.max(0, ...(cells.length ? cells.map((c) => c.size) : [s.fontSize])) * s.lineHeight,
    length: Math.max(0, cells.reduce((sum, c) => sum + c.step, 0) - (cells.length ? s.letterSpacing : 0)),
  });
  parasOf(n).forEach((para, i, all) => {
    let at = para.start;
    let cells: Cell[] = [];
    let used = 0;
    for (const g of splitGraphemes((n.text ?? '').slice(para.start, para.end))) {
      const look = pieces.find((p) => at >= p.start && at < p.end)?.look ?? {};
      const { fontSize, letterSpacing } = styleWith(s, look);
      const cell = { text: g, start: at, look, size: fontSize, step: fontSize * (g.trim() ? 1 : SPACE) + letterSpacing };
      at += g.length;
      if (used + cell.step - letterSpacing > room + 0.01 && cells.length) {
        // Break at the last space, or right here when there is none, as in Chinese and Japanese.
        const space = g.trim() ? cells.map((c) => !c.text.trim()).lastIndexOf(true) : cells.length;
        const next = space > 0 ? cells.splice(space) : [];
        close(cells, 0);
        cells = next.filter((c, k) => k > 0 || c.text.trim());
        used = cells.reduce((sum, c) => sum + c.step, 0);
        if (!g.trim() && !cells.length) continue;
      }
      cells.push(cell);
      used += cell.step;
    }
    close(cells, i < all.length - 1 ? s.paragraphSpacing ?? 0 : 0);
  });
  const width = columns.reduce((sum, c) => sum + c.width + c.gap, 0);
  const height = Math.max(1, ...columns.map((c) => c.length));
  const box = { width: n.textResize === 'fixed' ? n.width : width, height: room === Infinity ? height : room };
  let x = (box.width - width) * { top: 0, middle: 0.5, bottom: 1 }[s.verticalAlign];
  const letters = columns.flatMap((c) => {
    let y = (box.height - c.length) * { left: 0, center: 0.5, right: 1 }[s.align];
    const middle = x + c.width / 2;
    x += c.width + c.gap;
    return c.cells.flatMap((cell) => { const { step, ...rest } = cell; const top = y; y += step; return cell.text.trim() ? [{ ...rest, cx: s.vertical === 'rl' ? box.width - middle : middle, y: top }] : []; });
  });
  return { letters, width: Math.max(1, width), height: box.height };
}

/** Changes which way a text runs. Its top left corner stays where it is. */
export function turnText(edit: Edit, id: string, to: 'across' | 'rl' | 'lr'): void {
  const n = edit.nodes[id];
  if (!n?.textStyle) return;
  edit.cornered.add(id);
  edit.patch(id, {
    textStyle: { ...n.textStyle, vertical: to === 'across' ? undefined : to },
    // The box was made for the other direction.
    ...(!!n.textStyle.vertical !== (to !== 'across') ? { textPath: undefined, textResize: 'auto-width' as const } : {}),
  });
}
