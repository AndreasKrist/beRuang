import { piecesOf, styleRange, styleWith } from './richText.ts';
import type { DesignNode, TextRun, TextRunLook, TextStyle } from './types.ts';

/*
 * Lists and space between paragraphs. A paragraph is a line of the text as typed. Whether it is in a list
 * is a look of its letters, like bold, so it stays with its words when the text around it changes.
 */

export type ListKind = 'bullet' | 'number';
export interface TextPara { start: number; /** Up to its line break, not including it. */ end: number; list: ListKind | null; mark: string; indent: number; look: TextRunLook }

const listOf = (style: TextStyle, look: TextRunLook): ListKind | null => { const l = look.list ?? style.list; return l === 'bullet' || l === 'number' ? l : null; };

/** The look that decides about a paragraph: that of its first letter, or of the line break before an empty last one. */
function lookAt(n: Pick<DesignNode, 'text' | 'runs'>, start: number): TextRunLook {
  const at = start < (n.text?.length ?? 0) ? start : Math.max(0, start - 1);
  return piecesOf(n).find((p) => at >= p.start && at < p.end)?.look ?? {};
}

export function parasOf(n: DesignNode): TextPara[] {
  const text = n.text ?? '';
  const style = n.textStyle!;
  let start = 0;
  let count = 0;
  const out = text.split('\n').map((line) => {
    const look = lookAt(n, start);
    const list = listOf(style, look);
    count = list === 'number' ? count + 1 : 0;
    const { list: _list, ...rest } = look;
    const para: TextPara = { start, end: start + line.length, list, mark: list === 'bullet' ? '•' : list ? `${count}.` : '', indent: 0, look: rest };
    start += line.length + 1;
    return para;
  });
  // Every item of a list is as far in as its longest number needs.
  const digits = Math.max(1, ...out.filter((p) => p.list === 'number').map((p) => p.mark.length - 1));
  for (const p of out) if (p.list) p.indent = Math.round(styleWith(style, p.look).fontSize * (p.list === 'bullet' ? 1.3 : 1 + digits * 0.6) * 10) / 10;
  return out;
}

/** Whether the text needs to be laid out paragraph by paragraph. */
export function hasParagraphs(n: Pick<DesignNode, 'text' | 'runs' | 'textStyle'>): boolean {
  if (n.textStyle?.vertical) return false;
  const s = n.textStyle!;
  return (s.list !== undefined && s.list !== 'none') || !!n.runs?.some((r) => r.look.list && r.look.list !== 'none') || (!!s.paragraphSpacing && !!n.text?.includes('\n'));
}

/** Without what only makes sense for whole paragraphs, for text on one line. */
export const plainStyle = (s: TextStyle): TextStyle => ({ ...s, list: undefined, paragraphSpacing: undefined, maxLines: undefined, vertical: undefined });

/** One paragraph as a text layer of its own. */
export function paraNode(n: DesignNode, p: Pick<TextPara, 'start' | 'end'>): DesignNode {
  const runs = n.runs?.filter((r) => r.end > p.start && r.start < p.end)
    .map((r) => ({ start: Math.max(0, r.start - p.start), end: Math.min(p.end, r.end) - p.start, look: r.look }));
  return { ...n, text: (n.text ?? '').slice(p.start, p.end), runs: runs?.length ? runs : undefined, textStyle: plainStyle(n.textStyle!) };
}
export const markNode = (n: DesignNode, p: TextPara): DesignNode => ({
  ...n, text: p.mark, textStyle: { ...plainStyle(n.textStyle!), align: 'left', decoration: 'none' }, textResize: 'auto-width',
  runs: Object.keys(p.look).length ? [{ start: 0, end: p.mark.length, look: { ...p.look, decoration: undefined } }] : undefined,
});

/** Puts the paragraphs between two spots in a list, or takes them out of it with null. */
export function setList(n: DesignNode, from: number, to: number, kind: ListKind | null): Pick<DesignNode, 'runs' | 'textStyle'> {
  const text = n.text ?? '';
  const paras = parasOf(n).filter((p) => p.start <= to && p.end >= from);
  const [start, end] = [paras[0].start, paras.at(-1)!.end];
  const clear = (runs: TextRun[] | undefined) => {
    const left = runs?.map((r) => { const { list: _list, ...look } = r.look; return { ...r, look }; }).filter((r) => Object.keys(r.look).length);
    return left?.length ? left : undefined;
  };
  if (start === 0 && end >= text.length) return { runs: clear(n.runs), textStyle: { ...n.textStyle!, list: kind ?? undefined } };
  // The line break belongs to its paragraph; an empty last one only has the break before it.
  const first = start === text.length ? start - 1 : start;
  return { textStyle: n.textStyle, runs: styleRange(n, first, Math.min(text.length, end + 1), { list: kind ?? (n.textStyle!.list && n.textStyle!.list !== 'none' ? 'none' : undefined) }) };
}
