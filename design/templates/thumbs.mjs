// Draws the pictures of the built-in templates with the editor's own engine.
// Needs a dev server and Chrome: BASE=http://localhost:5173 node design/templates/thumbs.mjs <playwright-core folder> [id ...]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [lib, ...only] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(path.resolve(lib, 'index.mjs')).href);
const out = process.env.OUT ?? new URL('../../src/design/templates/thumbs/', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1');
const most = Number(process.env.SIZE ?? 360);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.goto(`${process.env.BASE ?? 'http://localhost:5173'}/privacy.html`);
const all = JSON.parse(fs.readFileSync(new URL('../../src/design/templates/index.json', import.meta.url), 'utf8')).map((t) => t.id).filter((id) => !only.length || only.includes(id));
await page.evaluate(async () => {
  const [{ Engine }, { builtinImage }, gallery, templates, { Edit }] = await Promise.all(['/src/design/engine/engine.ts', '/src/design/builtins.ts', '/src/design/gallery.ts', '/src/design/model/templates.ts', '/src/design/model/document.ts'].map((p) => import(p)));
  const engine = await Engine.create((id) => builtinImage({ asset: id.replace(/^asset:/, '') }));
  engine.hints = true;
  window.draw = async (id, lang, most) => {
    let doc = templates.createDocumentFromTemplate(await gallery.loadTemplate(id, lang));
    await engine.ready(doc);
    const fit = new Edit(doc, engine.measureText);
    for (const n of Object.values(fit.nodes)) if (n.type === 'text') fit.touch(n.id);
    doc = fit.finish();
    await engine.ready(doc);
    const root = Object.values(doc.nodes).find((n) => doc.pages[n.parentId]);
    const blob = await engine.exportNode(doc, root.id, most / Math.max(root.width, root.height), 'webp');
    return [...new Uint8Array(await blob.arrayBuffer())];
  };
});
let bytes = 0;
for (const id of all) for (const lang of ['en', 'id']) {
  const data = Buffer.from(await page.evaluate(([i, l, m]) => window.draw(i, l, m), [id, lang, most]));
  bytes += data.length;
  fs.writeFileSync(path.join(out, `${id}${lang === 'id' ? '.id' : ''}.webp`), data);
}
console.log(all.length * 2, 'pictures,', Math.round(bytes / 1024), 'KB');
await browser.close();
