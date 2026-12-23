import qrcode from 'qrcode-generator';
import { setPaths } from './commands.ts';
import { createNode, solid, type Edit } from './document.ts';
import type { DesignNode, QrSpec, VectorPath } from './types.ts';
import { fromPathText } from './vector.ts';

/* QR codes as one vector. The text stays with the layer, so it can be changed later. */

/** UTF-8, so other alphabets and emoji survive being scanned. */
const bytes = (text: string): string => String.fromCharCode(...new TextEncoder().encode(text));

/** Dark squares by row. Null when the text is too long for a code. */
export function qrModules(spec: QrSpec): boolean[][] | null {
  try {
    const qr = qrcode(0, spec.level);
    qr.addData(bytes(spec.text || ' '), 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => qr.isDark(y, x)));
  } catch { return null; }
}

const square = (x: number, y: number, w: number, h: number): string => `M${x} ${y}h${w}v${h}h${-w}Z`;
const rounded = (x: number, y: number, s: number, r: number): string => `M${x + r} ${y}h${s - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${s - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - s}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - s}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** One px for each square of the code. Cut out by the even-odd rule. */
export function qrPaths(modules: boolean[][], soft: boolean): VectorPath[] {
  const n = modules.length;
  const corner = (x: number, y: number) => (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
  let d = '';
  for (const [cx, cy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    d += soft ? rounded(cx, cy, 7, 2) + rounded(cx + 1, cy + 1, 5, 1.3) + rounded(cx + 2, cy + 2, 3, 1) : square(cx, cy, 7, 7) + square(cx + 1, cy + 1, 5, 5) + square(cx + 2, cy + 2, 3, 3);
  }
  modules.forEach((row, y) => {
    for (let x = 0; x < n; x++) {
      if (!row[x] || corner(x, y)) continue;
      // Round dots look nice, but many scanners can't read them. Squares with soft corners always work.
      if (soft) { d += rounded(x, y, 1, 0.34); continue; }
      let to = x;
      while (to + 1 < n && row[to + 1] && !corner(to + 1, y)) to++;
      d += square(x, y, to - x + 1, 1);
      x = to;
    }
  });
  return fromPathText(d);
}

/** Empty squares around a code. The standard asks for four, or scanners may not find it. */
export const QUIET = 4;
const SCALE = { h: 'scale', v: 'scale' } as const;

/** The drawn code itself: the layer, or the vector in its white box. */
export const qrCode = (edit: Pick<Edit, 'nodes' | 'children'>, id: string): DesignNode | undefined =>
  (edit.nodes[id].type === 'vector' ? edit.nodes[id] : edit.children(id).find((k) => k.type === 'vector'));

const blank = (): Partial<DesignNode> => ({ vector: { width: 1, height: 1, evenOdd: true, paths: fromPathText(square(0, 0, 1, 1)) }, fills: [solid('#16161A')], strokes: [], strokeWidth: 0 });

/**
 * Draws the code at the size its layer has. A code without a white box gets one when `quiet` is asked for,
 * and that is another layer: its id is returned. Null when the text doesn't fit in a code.
 */
export function drawQr(edit: Edit, id: string, spec: QrSpec): string | null {
  const modules = qrModules(spec);
  if (!modules) return null;
  let n = edit.nodes[id];
  if (n.type === 'vector') {
    if (!spec.quiet) {
      setPaths(edit, id, qrPaths(modules, spec.soft), true);
      edit.patch(id, { qr: spec, x: n.x, y: n.y, width: n.width, height: n.height });
      return id;
    }
    const { parentId, order, name, x, y, width, height, rotation, constraints, opacity, fills } = n;
    n = edit.insert(createNode('frame', { parentId, order, name, x, y, width, height, rotation, constraints, opacity, fills: [], clip: false, lockRatio: true }));
    edit.insert(createNode('vector', { parentId: n.id, order: 'V', name: 'Code', constraints: SCALE, ...blank(), fills }));
    edit.remove(id);
  }
  const was = n.qr;
  const code = qrCode(edit, n.id) ?? edit.insert(createNode('vector', { parentId: n.id, order: edit.topOrder(n.id), name: 'Code', constraints: SCALE, ...blank() }));
  if (spec.quiet && !was?.quiet && !n.fills.some((p) => p.visible)) edit.patch(n.id, { fills: [solid('#FFFFFF')] });
  if (!spec.quiet && was?.quiet) edit.patch(n.id, { fills: [] });
  edit.patch(n.id, { qr: spec });
  setPaths(edit, code.id, qrPaths(modules, spec.soft), true);
  const edge = spec.quiet ? QUIET / (modules.length + QUIET * 2) : 0;
  const { width, height } = edit.nodes[n.id];
  edit.patch(code.id, { x: width * edge, y: height * edge, width: width * (1 - edge * 2), height: height * (1 - edge * 2) });
  return n.id;
}

export function insertQr(edit: Edit, spec: QrSpec, parentId: string, x: number, y: number, size: number, name: string): string | null {
  const box = edit.insert(createNode('frame', { parentId, order: edit.topOrder(parentId), name, x, y, width: size, height: size, fills: [], clip: false, lockRatio: true })).id;
  if (drawQr(edit, box, spec)) return box;
  edit.remove(box);
  return null;
}
