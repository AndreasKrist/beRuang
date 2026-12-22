// Turns the icon packages into one small text file per set: `name|words|path`, one icon a line.
// Usage: npm i lucide-static @tabler/icons @phosphor-icons/core in a temporary folder, then
//   node design/templates/build-icons.mjs <that folder>/node_modules
import fs from 'node:fs';
import path from 'node:path';

const from = process.argv[2];
const out = new URL('../../src/design/assets/icons/', import.meta.url);
const n = (v) => +(+v).toFixed(3);
/** A path of its own may start with a small `m`; joined to another one that would mean "from there". */
const fromStart = (d) => d.trim().replace(/^m\s*(-?[\d.]+(?:e-?\d+)?)[\s,]*(-?(?:\d+\.?\d*|\.\d+))\s*,?(?=(.?))/, (_, x, y, next) => `M${x} ${y}${/[-\d.]/.test(next) ? 'l' : ''}`);
/** Every basic SVG shape as path data, so an icon is always one drawing. */
export function toPath([tag, a]) {
  if (tag === 'path') return fromStart(a.d);
  if (tag === 'line') return `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`;
  if (tag === 'polyline' || tag === 'polygon') { const p = a.points.trim().split(/[\s,]+/).map(Number); return p.map((v, i) => (i % 2 ? '' : `${i ? 'L' : 'M'}${n(v)} ${n(p[i + 1])}`)).join('') + (tag === 'polygon' ? 'Z' : ''); }
  if (tag === 'circle' || tag === 'ellipse') { const rx = +(a.r ?? a.rx); const ry = +(a.r ?? a.ry); return `M${n(+a.cx - rx)} ${n(a.cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(rx * 2)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-rx * 2)} 0Z`; }
  if (tag === 'rect') {
    const [x, y, w, h] = [+(a.x ?? 0), +(a.y ?? 0), +a.width, +a.height]; const r = Math.min(+(a.rx ?? a.ry ?? 0), w / 2, h / 2);
    if (!r) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}Z`;
    return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
  }
  throw new Error(`unknown shape ${tag}`);
}
const line = (name, words, d) => `${name}|${[...new Set(words.map((w) => String(w).toLowerCase()).filter((w) => w && w !== name && !/[|\n]/.test(w)))].join(' ')}|${d.replace(/\s*\n\s*/g, ' ')}`;
const save = (name, lines) => { fs.writeFileSync(new URL(`${name}.txt`, out), lines.join('\n')); console.log(name, lines.length, 'icons', Math.round(lines.join('\n').length / 1024), 'KB'); };
const json = (p) => JSON.parse(fs.readFileSync(path.join(from, p), 'utf8'));

if (from) {
  const nodes = json('lucide-static/icon-nodes.json'); const tags = json('lucide-static/tags.json');
  // Two names for one drawing become one icon: the shorter name, with the other as a search word.
  const byPath = new Map();
  for (const [name, shapes] of Object.entries(nodes)) { const d = shapes.map(toPath).join(''); byPath.set(d, [...(byPath.get(d) ?? []), name]); }
  save('lucide', [...byPath].map(([d, names]) => { const [name, ...rest] = names.sort((x, y) => x.length - y.length); return line(name, [...rest, ...names.flatMap((k) => tags[k] ?? [])], d); }));
  const outline = json('@tabler/icons/tabler-nodes-outline.json'); const info = json('@tabler/icons/icons.json');
  save('tabler', Object.entries(outline).map(([name, shapes]) => line(name, [...(info[name]?.tags ?? []), info[name]?.category ?? ''], shapes.map(toPath).join(''))));
  const { icons } = await import(new URL(`file:///${path.resolve(from, '@phosphor-icons/core/dist/index.mjs').replace(/\\/g, '/')}`).href);
  save('phosphor', icons.map((i) => { const svg = fs.readFileSync(path.join(from, `@phosphor-icons/core/assets/regular/${i.name}.svg`), 'utf8'); return line(i.name, [...i.tags, ...i.categories], [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => fromStart(m[1])).join('')); }));
}
