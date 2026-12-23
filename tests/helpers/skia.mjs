import { createRequire } from 'node:module';
import path from 'node:path';
import { fromPathText, outlineOf, toPathText } from '../../src/design/model/vector.ts';

/* The path arithmetic the editor uses, from the same CanvasKit, for tests that run without a browser. */

const require = createRequire(import.meta.url);
const file = require.resolve('canvaskit-wasm/bin/canvaskit.js');
export const ck = await require(file)({ locateFile: (f) => path.join(path.dirname(file), f) });

const trace = ({ paths, evenOdd }) => { const p = ck.Path.MakeFromSVGString(toPathText(paths)); p.setFillType(evenOdd ? ck.FillType.EvenOdd : ck.FillType.Winding); return p; };
const read = (p) => { const out = { paths: fromPathText(p.toSVGString()), evenOdd: p.getFillType() === ck.FillType.EvenOdd }; p.delete(); return out; };

export const combine = (shapes, op) => {
  const how = { union: ck.PathOp.Union, subtract: ck.PathOp.Difference, intersect: ck.PathOp.Intersect, exclude: ck.PathOp.XOR }[op];
  return read(shapes.map(trace).reduce((a, b) => ck.Path.MakeFromOp(a, b, how)));
};
export const outlineStroke = (n) => read(trace(n.type === 'line' ? { paths: [{ closed: false, points: [{ x: 0, y: 0 }, { x: n.width, y: 0 }].map((p) => ({ ...p, inX: 0, inY: 0, outX: 0, outY: 0 })) }], evenOdd: false } : outlineOf(n)).makeStroked({ width: n.strokeWidth }));
/** How much of the plane a shape covers. */
export const areaOf = (shape) => { const p = trace(shape); const b = p.getBounds(); let n = 0; const step = Math.max((b[2] - b[0]) / 200, 0.01); const stepY = Math.max((b[3] - b[1]) / 200, 0.01); for (let y = b[1] + stepY / 2; y < b[3]; y += stepY) for (let x = b[0] + step / 2; x < b[2]; x += step) if (p.contains(x, y)) n++; p.delete(); return n * step * stepY; };
