// Draws the little pictures of the photo filters. Same use as thumbs.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PHOTO_PRESETS } from '../../src/design/model/photoPresets.ts';

const { chromium } = await import(pathToFileURL(path.resolve(process.argv[2], 'index.mjs')).href);
const out = new URL('../../src/design/assets/filters/', import.meta.url);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.goto(`${process.env.BASE ?? 'http://localhost:5173'}/privacy.html`);
await page.evaluate(async () => {
  const [{ Engine }, { builtinImage }, m, { builtinEntry }, { imagePaint }, looks] = await Promise.all(['/src/design/engine/engine.ts', '/src/design/builtins.ts', '/src/design/model/document.ts', '/src/design/model/builtinImages.ts', '/src/design/model/photos.ts', '/src/design/model/photoPresets.ts'].map((p) => import(p)));
  const engine = await Engine.create((id) => builtinImage({ asset: id.replace(/^asset:/, '') }));
  window.draw = async (id) => {
    const doc = m.createDocument('filters');
    const image = builtinEntry('photo-swan-lake');
    const e = new m.Edit(doc);
    e.images = { [image.id]: image };
    const adjust = looks.presetAdjust(looks.PHOTO_PRESETS.find((p) => p.id === id));
    const f = e.insert(m.createNode('rectangle', { parentId: Object.keys(doc.pages)[0], order: 'V', width: 132, height: 99, fills: [{ ...imagePaint(image.id), zoom: 1.25, panX: -0.2, ...(id === 'original' ? {} : { adjust }) }] })).id;
    const made = e.finish();
    await engine.ready(made);
    return [...new Uint8Array(await (await engine.exportNode(made, f, 1, 'webp')).arrayBuffer())];
  };
});
for (const { id } of PHOTO_PRESETS) fs.writeFileSync(new URL(`${id}.webp`, out), Buffer.from(await page.evaluate((i) => window.draw(i), id)));
console.log(PHOTO_PRESETS.length, 'pictures');
await browser.close();
