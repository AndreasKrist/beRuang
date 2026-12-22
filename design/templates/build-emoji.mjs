// Packs a choice of Noto Emoji drawings into one text file per group: `emoji|name|words|svg`, one a line.
// v2.034 is the last release whose LICENSE file is Apache 2.0; later ones carry the Open Font License.
// Usage: npm i emojibase-data (MIT, for the names) in a temporary folder, then
//   node design/templates/build-emoji.mjs <that folder>/node_modules
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const TAG = 'v2.034';
const RAW = `https://raw.githubusercontent.com/googlefonts/noto-emoji/${TAG}`;
const need = createRequire(path.resolve(process.argv[2], 'x.js'));
const data = need('emojibase-data/en/data.json');
const out = new URL('../../src/design/assets/emoji/', import.meta.url);
const GROUPS = { 0: ['smileys', 130], 1: ['people', 70], 3: ['nature', 120], 4: ['food', 115], 5: ['travel', 90], 6: ['activities', 75], 7: ['objects', 110], 8: ['symbols', 70] };

const sizes = new Map((await (await fetch(`https://api.github.com/repos/googlefonts/noto-emoji/git/trees/${TAG}:svg`)).json()).tree.map((t) => [t.path, t.size]));
/** Drawing only: no comments, editor leftovers, ids nobody points at, or needless digits. */
const clean = (svg) => {
  let s = svg.replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '').replace(/\s(?:xml:space|style="enable-background[^"]*"|version="[^"]*"|xmlns:(?!xlink)\w+="[^"]*"|x="0px"|y="0px"|enable-background="[^"]*")(?:="[^"]*")?/g, '');
  s = s.replace(/-?\d*\.\d{3,}/g, (n) => String(Math.round(Number(n) * 100) / 100)).replace(/>\s+</g, '><').replace(/\s+/g, ' ');
  s = s.replace(/ id="([^"]+)"/g, (all, id) => (s.split(`#${id}`).length > 1 ? all : ''));
  return s.replace(/ (?=\/?>)/g, '').trim();
};
const lists = {};
for (const e of data) {
  const group = GROUPS[e.group];
  if (!group) continue;
  const file = `emoji_u${e.hexcode.toLowerCase().split('-').filter((c) => c !== 'fe0f').join('_')}.svg`;
  const list = (lists[group[0]] ??= []);
  if (list.length < group[1] && sizes.has(file) && sizes.get(file) < 11_000) list.push({ file, e });
}
let total = 0;
for (const [name, list] of Object.entries(lists)) {
  const lines = [];
  for (let i = 0; i < list.length; i += 16) {
    lines.push(...await Promise.all(list.slice(i, i + 16).map(async ({ file, e }) => {
      const res = await fetch(`${RAW}/svg/${file}`);
      if (!res.ok) throw new Error(`${file}: ${res.status}`);
      return [e.emoji, e.label, (e.tags ?? []).join(' '), clean(await res.text())].join('|');
    })));
  }
  const text = lines.join('\n');
  total += text.length;
  fs.writeFileSync(new URL(`${name}.txt`, out), text);
  console.log(name, lines.length, Math.round(text.length / 1024), 'KB');
}
fs.writeFileSync(new URL('LICENSE.txt', out), `Noto Emoji ${TAG}, https://github.com/googlefonts/noto-emoji\nCopyright Google LLC. The drawings here were made smaller without changing how they look.\n\n${await (await fetch(`${RAW}/LICENSE`)).text()}`);
console.log(Math.round(total / 1024), 'KB in all');
