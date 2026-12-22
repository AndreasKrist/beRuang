// Writes every built-in template to src/design/templates as JSON. Run: node design/templates/build.mjs
// Thumbnails are made separately, by the editor's own engine: see design/templates/README.md.
import fs from 'node:fs';
import { childrenOf, packDocument } from '../../src/design/model/document.ts';
import { etherealSwans, PHRASES } from './ethereal-swans.mjs';
import print from './print.mjs';
import screens from './screens.mjs';
import social from './social.mjs';

const swans = etherealSwans('en');
const swansId = etherealSwans('id');
const texts = Object.fromEntries(Object.entries({ [swans.title]: 'title' }).map(([id, key]) => [id, PHRASES[key].id]));
for (const n of childrenOf(swans.doc.nodes, swans.frame)) { const key = { Note: 'note', 'Side note': 'side', Date: 'date' }[n.name]; if (key) texts[n.id] = PHRASES[key].id; }
const first = { id: 'ethereal-swans', category: 'poster', name: ['Ethereal Swans', 'Angsa Sunyi'], width: 1123, height: 1587, doc: swans.doc, root: swans.frame, idTexts: texts, idRuns: { [swans.title]: swansId.doc.nodes[swansId.title].runs } };

/** Short names instead of random ones: smaller files, and the same file every time. */
function settle(t) {
  const names = new Map([[Object.keys(t.doc.pages)[0], 'page']]);
  const walk = (id) => { names.set(id, `n${names.size}`); childrenOf(t.doc.nodes, id).forEach((n) => walk(n.id)); };
  walk(t.root);
  let paints = 0;
  const text = JSON.stringify({ doc: packDocument(t.doc), id: t.idTexts, runs: t.idRuns });
  const known = [...names].reduce((s, [from, to]) => s.replaceAll(`"${from}"`, `"${to}"`), text);
  return JSON.parse(known.replace(/"id":"([0-9a-z]{12})"/g, () => `"id":"p${paints++}"`));
}

const out = new URL('../../src/design/templates/', import.meta.url);
const all = [first, ...social, ...print, ...screens];
for (const t of all) fs.writeFileSync(new URL(`${t.id}.json`, out), JSON.stringify(settle(t)));
fs.writeFileSync(new URL('index.json', out), `${JSON.stringify(all.map((t) => ({ id: t.id, category: t.category, en: t.name[0], idn: t.name[1], width: t.width, height: t.height })), null, 1)}\n`);
console.log(all.length, 'templates in', new Set(all.map((t) => t.category)).size, 'categories');
