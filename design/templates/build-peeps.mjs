// Turns the drawings of Open Peeps (Pablo Stanley, CC0) into small text files for the editor.
// The parts come from the npm package react-peeps 0.1.10 (MIT), which only wraps them in React:
//   npm pack react-peeps@0.1.10 && tar xzf react-peeps-0.1.10.tgz
//   node design/templates/build-peeps.mjs <folder>/package/lib/peeps
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fromPathText, transformPaths } from '../../src/design/model/vector.ts';

const from = path.resolve(process.argv[2]);
const out = new URL('../../src/design/assets/peeps/', import.meta.url);
// The package asks for React; it gets ours.
const require = createRequire(import.meta.url);
const Module = require('node:module');
const resolve = Module._resolveFilename;
const react = require.resolve('react');
Module._resolveFilename = function (id, ...rest) { return id === 'react' ? react : resolve.call(this, id, ...rest); };

const LINE = '#000001';
const BACK = '#fffffe';
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const matrixOf = (t = '') => [...t.matchAll(/(\w+)\(([^)]*)\)/g)].reduce((m, [, kind, list]) => {
  const a = list.split(/[\s,]+/).filter(Boolean).map(Number);
  if (kind === 'translate') return mul(m, [1, 0, 0, 1, a[0], a[1] ?? 0]);
  if (kind === 'scale') return mul(m, [a[0], 0, 0, a[1] ?? a[0], 0, 0]);
  if (kind === 'matrix') return mul(m, a);
  if (kind === 'rotate') { const r = (a[0] * Math.PI) / 180; const [c, s, x, y] = [Math.cos(r), Math.sin(r), a[1] ?? 0, a[2] ?? 0]; return mul(m, [c, s, -s, c, x - c * x + s * y, y - s * x - c * y]); }
  throw new Error(`transform ${kind}`);
}, [1, 0, 0, 1, 0, 0]);
const n = (v) => String(Math.round(v * 10) / 10);
/** Relative curves with one decimal: a third of the size, and nothing of it can be seen. */
const pack = (paths) => paths.map((p) => {
  const pts = p.points.map((q) => ({ x: +n(q.x), y: +n(q.y), in: q.in, out: q.out }));
  let d = `M${n(pts[0].x)} ${n(pts[0].y)}`;
  const list = p.closed ? [...pts, pts[0]] : pts;
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1], list[i]];
    if (!a.out && !b.in) { d += `l${n(b.x - a.x)} ${n(b.y - a.y)}`; continue; }
    d += `c${[a.out?.x ?? 0, a.out?.y ?? 0, b.x - a.x + (b.in?.x ?? 0), b.y - a.y + (b.in?.y ?? 0), b.x - a.x, b.y - a.y].map(n).join(' ')}`;
  }
  return (d + (p.closed ? 'z' : '')).replace(/ -/g, '-').replace(/([clM ])0\./g, '$1.').replace(/-0\./g, '-.');
}).join('');

/** A knife, and someone's autograph. */
const LEFT_OUT = new Set(['None', 'Killer', 'Selena']);
const odd = new Set();
function draw(el, m = [1, 0, 0, 1, 0, 0]) {
  if (!el || typeof el !== 'object') return [];
  if (Array.isArray(el)) return el.flatMap((k) => draw(k, m));
  if (typeof el.type === 'function') return draw(el.type(el.props), m);
  if (el.type === 'defs') return [];
  const at = mul(m, matrixOf(el.props.transform));
  if (el.type !== 'path') return draw(el.props.children, at);
  const { fill, stroke, d } = el.props;
  if (stroke && stroke !== 'none') odd.add(`stroke ${stroke}`);
  const color = fill === LINE ? 'l' : fill === BACK ? 'b' : /^#[0-9a-f]{3,6}$/i.test(fill ?? '') ? fill : 'l';
  if (color !== 'l' && color !== 'b') odd.add(fill);
  return fill === 'none' ? [] : [`${color}${pack(transformPaths(fromPathText(d), at))}`];
}

const OFFSET = { hair: [225, 0], face: [384, 186], facialHair: [348, 338], accessories: [272, 241] };
mkdirSync(out, { recursive: true });
for (const [file, folders] of Object.entries({ head: ['hair', 'face', 'facialHair', 'accessories'], bust: ['pose/bust'], standing: ['pose/standing'], sitting: ['pose/sitting'] })) {
  const lines = folders.flatMap((folder) => readdirSync(path.join(from, folder)).filter((f) => /^[A-Z].*\.js$/.test(f) && !LEFT_OUT.has(f.slice(0, -3))).flatMap((f) => {
    const name = f.slice(0, -3);
    const [x, y] = OFFSET[folder] ?? [0, 0];
    const parts = draw(Object.values(require(path.join(from, folder, f))).find((v) => typeof v === 'function')({ strokeColor: LINE, backgroundColor: BACK }), [1, 0, 0, 1, x, y]);
    return parts.length ? [`${folder.split('/').at(-1)}|${name.replace(/([a-z])([A-Z])/g, '$1 $2')}|${parts.join('|')}`] : [];
  }));
  writeFileSync(new URL(`${file}.txt`, out), `${lines.join('\n')}\n`);
  console.log(file, lines.length, 'drawings', Math.round(lines.join('\n').length / 1024), 'KB');
}
console.log('other colors or strokes:', [...odd].join(', ') || 'none');
