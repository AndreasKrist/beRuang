// Draws the pictures of the font pairs. Same use as thumbs.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FONT_PAIRS } from '../../src/design/model/fontPairs.ts';

const { chromium } = await import(pathToFileURL(path.resolve(process.argv[2], 'index.mjs')).href);
const out = new URL('../../src/design/assets/pairs/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.goto(`${process.env.BASE ?? 'http://localhost:5173'}/privacy.html`);
await page.evaluate(async () => {
  const [{ Engine }, m, pairs] = await Promise.all(['/src/design/engine/engine.ts', '/src/design/model/document.ts', '/src/design/model/fontPairs.ts'].map((p) => import(p)));
  const engine = await Engine.create(async () => null);
  window.draw = async (id) => {
    const doc = m.createDocument('pairs');
    const page = Object.keys(doc.pages)[0];
    const build = (measure) => { const e = new m.Edit(doc, measure); const f = e.insert(m.createNode('frame', { parentId: page, order: 'V', width: 440, height: 150 })).id; pairs.insertFontPair(e, pairs.FONT_PAIRS.find((p) => p.id === id), f, 24, 28, 49, 'Sunday rain', 'Slow coffee, warm bread, and nowhere to be.'); return [e.finish(), f]; };
    await engine.ready(build()[0]);
    const [made, frame] = build(engine.measureText);
    await engine.ready(made);
    return [...new Uint8Array(await (await engine.exportNode(made, frame, 1, 'webp')).arrayBuffer())];
  };
});
for (const { id } of FONT_PAIRS) fs.writeFileSync(new URL(`${id}.webp`, out), Buffer.from(await page.evaluate((i) => window.draw(i), id)));
console.log(FONT_PAIRS.length, 'pictures');
await browser.close();
