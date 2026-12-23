import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { openBrowser, openEditor, roundInside, serve, violations } from './browser.mjs';

/* Importing a web page, a Figma file and an SVG that was copied in Figma, through the windows people use. Figma itself is played by the test. */

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4H6YGRwzEcQB1whexUXCZmAAAAABJRU5ErkJggg==';
const PAGE = `<!doctype html><html><head><title>Kopi Senja</title>
<link rel="stylesheet" href="https://evil.example/a.css"><script>parent.HACKED = 1; window.top.HACKED = 1</script>
<style>@import url("https://evil.example/b.css");
  body { margin: 0; font: 16px/24px Inter, sans-serif; color: #16161a; background: #faf7f0 }
  .bar { display: flex; align-items: center; justify-content: space-between; padding: 16px 40px; background: #fff; border-bottom: 2px solid #16161a }
  .links { display: flex; gap: 24px }
  .hero { padding: 80px 40px; background: linear-gradient(90deg, #2653f5, #ec3d96); color: #fff }
  h1 { margin: 0 0 16px; font-size: 48px; line-height: 56px }
  .btn { display: inline-block; padding: 12px 20px; border-radius: 999px; background: #ffc928; color: #16161a; font-weight: 700; box-shadow: 0 4px 0 rgba(0,0,0,.5) }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; padding: 40px }
  .card { padding: 20px; border: 1px solid #ccc; border-radius: 12px; background: #fff }
  .turned { width: 100px; height: 40px; margin: 20px; background: #14b87a; transform: rotate(30deg) }
  .deco::before { content: "x" }
</style></head><body onload="parent.HACKED = 2">
<header class="bar"><strong>Kopi Senja</strong><nav class="links"><a href="javascript:parent.HACKED=3">Menu</a><a href="/x">Lokasi</a></nav></header>
<section class="hero"><h1>Kopi yang <em>pelan</em></h1><p style="margin:0 0 16px">Diseduh tiap sore.</p><a class="btn" href="#">Pesan sekarang</a></section>
<div class="cards"><article class="card">Satu</article><article class="card">Dua</article><article class="card">Tiga</article></div>
<div class="turned"></div><p class="deco">Hai</p>
<img alt="Cangkir" src="${PIXEL}" style="width:120px;height:80px;object-fit:cover" onerror="parent.HACKED=4"><img src="/relative.png" width="10" height="10">
<svg width="40" height="40" viewBox="0 0 10 10"><style>.s{fill:#ff5626}</style><circle class="s" cx="5" cy="5" r="5" onclick="parent.HACKED=5"/></svg>
<ul><li>Teh</li></ul><input placeholder="Email"><iframe src="https://evil.example/"></iframe><form action="https://evil.example/"><button>Kirim</button></form>
</body></html>`;

describe('import', { concurrency: 3 }, () => {
let browser; let server;
before(async () => { [browser, server] = await Promise.all([openBrowser(), serve()]); });
after(async () => { await browser?.close(); await server?.close(); });
const inChrome = (name, fn) => test(name, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));
const open = async (page, words) => { await page.locator('.de-canvas').focus(); await page.keyboard.press('Control+/'); await page.keyboard.type(words); await page.keyboard.press('Enter'); await page.waitForSelector('.import-dialog'); };
const layers = (page) => page.evaluate(() => Object.values(ed.state.doc.nodes));

inChrome('HTML: links in a line keep the room between them, and words in a sentence stay one text', async () => {
  const page = await openEditor(browser, server.url);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Control+/');
  await page.keyboard.type('import html');
  assert.equal(await page.locator('.de-cmd [role=option]').first().innerText().then((t) => t.split('\n')[0]), 'Import HTML…');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.import-dialog');
  await page.locator('.import-dialog textarea').fill(`<title>Baris</title><style>body{margin:0;font:16px/24px Inter,sans-serif}nav a{margin-left:24px}.pad a{padding:0 12px}.chip span{display:inline-block;margin-right:16px}p{width:300px;margin:0.27px 0}p b{margin:0 20px}</style>
    <nav id="menu"><a>Menu</a><a>Lokasi</a><a>Kontak</a></nav><div class="pad" id="pad"><a>Satu</a><a>Dua</a></div><div class="chip" id="chip"><span>Kopi</span><span>Teh</span></div>
    <p id="long">Kami buka <b>setiap</b> hari dari pagi sampai malam, juga pada hari libur, di semua kota.</p>`);
  await page.locator('.import-dialog').getByRole('button', { name: 'Import', exact: true }).click();
  await page.locator('.import-dialog').getByRole('button', { name: 'Done' }).click();
  const all = await layers(page);
  const text = (t) => all.find((n) => n.type === 'text' && n.text === t);
  assert.ok(text('Menu') && text('Lokasi') && text('Kontak'), all.filter((n) => n.type === 'text').map((n) => n.text).join(' | '));
  const parent = (t) => all.find((n) => n.id === text(t).parentId);
  assert.deepEqual([parent('Menu').layout?.direction, parent('Menu').layout?.gap, parent('Menu').layout?.padding[3]], ['row', 24, 24]);
  assert.deepEqual([parent('Satu').layout?.gap, parent('Satu').layout?.padding[3], parent('Kopi').layout?.gap], [24, 12, 16]);
  for (const [a, b, gap] of [['Menu', 'Lokasi', 24], ['Satu', 'Dua', 24], ['Kopi', 'Teh', 16]]) assert.ok(Math.abs(text(b).x - text(a).x - text(a).width - gap) < 0.6, `${a} ${b}`);
  const long = all.find((n) => n.type === 'text' && n.text.startsWith('Kami buka'));
  assert.match(long.text, /^Kami buka \u00a0setiap\u00a0 hari dari pagi/);
  assert.ok(all.filter((n) => n.layout).every((n) => Number.isInteger(n.layout.gap)), JSON.stringify(all.filter((n) => n.layout).map((n) => [n.name, n.layout.gap])));
  await page.context().close();
});

inChrome('HTML: a page becomes frames, auto layout, text, pictures and shapes, and nothing in it runs or phones home', async () => {
  const page = await openEditor(browser, server.url);
  const asked = [];
  page.on('request', (r) => { if (/evil|relative/.test(r.url())) asked.push(r.url()); });
  await open(page, 'import html');
  await page.locator('.import-dialog textarea').fill(PAGE);
  await page.locator('.import-dialog').getByRole('button', { name: 'Import', exact: true }).click();
  await page.waitForSelector('.import-dialog__skipped');
  const skipped = await page.locator('.import-dialog__skipped').innerText();
  for (const word of [/2 stylesheets/, /1 script/, /1 embedded/, /1 decoration/, /1 picture/]) assert.match(skipped, word);
  assert.deepEqual([asked, await page.evaluate(() => window.HACKED), await page.locator('iframe').count()], [[], undefined, 0]);
  await page.locator('.import-dialog').getByRole('button', { name: 'Done' }).click();
  const all = await layers(page);
  const by = (name) => all.find((n) => n.name === name);
  const root = by('Kopi Senja');
  assert.deepEqual([root.type, root.width, root.fills[0].color], ['frame', 1440, '#FAF7F0']);
  const bar = by('bar');
  assert.deepEqual([bar.layout?.justify, bar.layout?.align, bar.layout?.padding.slice(1), bar.strokeSides], ['between', 'center', [40, 18, 40], [0, 0, 2, 0]]);
  assert.equal(by('links').layout?.gap, 24);
  assert.deepEqual([by('cards').layout?.mode, by('cards').layout?.columns, all.filter((n) => n.name === 'card').length], ['grid', 3, 3]);
  const hero = by('hero');
  assert.deepEqual([hero.fills[0].type, hero.fills[0].angle, hero.layout?.direction], ['linear', 90, 'column']);
  const title = all.find((n) => n.type === 'text' && n.text.startsWith('Kopi yang'));
  assert.deepEqual([title.text, title.textStyle.fontSize, title.runs.length, title.runs[0].look.italic], ['Kopi yang pelan', 48, 1, true]);
  const button = by('btn');
  assert.deepEqual([button.effects[0].type, button.radius[0] > 20, button.sizeX], ['drop-shadow', true, 'hug']);
  assert.equal(Math.round(by('turned').rotation), 30);
  assert.deepEqual([by('Cangkir').fills.at(-1).type, by('Cangkir').width], ['image', 120]);
  assert.ok(all.some((n) => n.type === 'vector' && n.fills[0]?.color === '#FF5626'), 'the drawing');
  for (const words of ['Email', 'Kirim', '•', 'Teh']) assert.ok(all.some((n) => n.text === words), words);
  await page.locator('.de-canvas').focus();
  await page.keyboard.press('Control+z');
  assert.equal((await layers(page)).length, 0, 'one undo takes it all back');
  await page.context().close();
});

inChrome('Figma: pages to choose from, layers and pictures, and the token goes to Figma only', async () => {
  const page = await openEditor(browser, server.url);
  const token = 'figd_made-up-for-this-test';
  const seen = [];
  const box = (id, name, x, more = {}) => ({ id, name, type: 'RECTANGLE', size: { x: 100, y: 80 }, relativeTransform: [[1, 0, x], [0, 1, 0]], absoluteBoundingBox: { x, y: 0, width: 100, height: 80 }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], ...more });
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  page.on('request', (r) => { if (JSON.stringify([r.url(), r.headers(), r.postData() ?? '']).includes(token)) seen.push(new URL(r.url()).host); });
  await page.context().route('https://api.figma.com/**', (route) => {
    const url = route.request().url();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'X-Figma-Token' } });
    if (route.request().headers()['x-figma-token'] !== token) return json(route, {}, 403);
    if (/depth=1/.test(url)) return json(route, { name: 'Brand', document: { id: '0:0', type: 'DOCUMENT', children: [{ id: '0:1', type: 'CANVAS', name: 'Cover' }, { id: '0:2', type: 'CANVAS', name: 'Screens' }] } });
    if (/\/images$/.test(url)) return json(route, { meta: { images: { abc: 'https://pictures.example/abc.png' } } });
    const id = new URL(url).searchParams.get('ids');
    return json(route, { nodes: { [id]: { document: id === '0:1' ? { id, type: 'CANVAS', name: 'Cover', children: [box('1:1', 'Red', 0), { id: '1:9', type: 'STICKY' }] } : { id, type: 'CANVAS', name: 'Screens', children: [box('2:1', 'Photo', 0, { fills: [{ type: 'IMAGE', imageRef: 'abc', scaleMode: 'FILL' }] })] } } } });
  });
  await page.context().route('https://pictures.example/**', (route) => route.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(PIXEL.split(',')[1], 'base64') }));
  await open(page, 'import from figma');
  const window_ = page.locator('.import-dialog');
  const found = [...await violations(page, 'import from Figma'), ...await roundInside(page, '.import-dialog')];
  assert.deepEqual(found, []);
  await window_.locator('input[type=url]').fill('https://www.figma.com/design/AbCdEf0123456789/Brand?t=x');
  await window_.locator('input[type=password]').fill('wrong');
  await window_.getByRole('button', { name: 'Show pages' }).click();
  await window_.getByText('Figma refused this token').waitFor();
  await window_.locator('input[type=password]').fill(token);
  await window_.getByRole('button', { name: 'Show pages' }).click();
  await window_.getByLabel('Screens').check();
  await window_.getByRole('button', { name: 'Import', exact: true }).click();
  await window_.locator('.import-dialog__skipped').waitFor();
  assert.match(await window_.locator('.import-dialog__skipped').innerText(), /1 item such as stickies/);
  const state = await page.evaluate(() => ({ pages: Object.values(ed.state.doc.pages).map((p) => p.name), nodes: Object.values(ed.state.doc.nodes).map((n) => [n.name, n.fills[0].type]), stored: JSON.stringify([{ ...localStorage }, { ...sessionStorage }, ed.state.doc]) }));
  assert.deepEqual([state.pages, state.nodes], [['Page 1', 'Cover', 'Screens'], [['Red', 'solid'], ['Photo', 'image']]]);
  assert.ok(!state.stored.includes(token), 'the token isn’t kept anywhere');
  assert.deepEqual([...new Set(seen)], ['api.figma.com']);
  await page.context().close();
});

inChrome('SVG copied in Figma: frames, shadows, pictures and masks', async () => {
  const page = await openEditor(browser, server.url);
  const svg = `<svg width="200" height="120" viewBox="0 0 200 120" fill="none" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<g clip-path="url(#clip0_1_2)"><rect width="200" height="120" fill="#FAF7F0"/><g filter="url(#filter0_d_1_2)"><rect x="20" y="20" width="60" height="40" rx="8" fill="#2653F5"/></g>
<rect x="100" y="20" width="60" height="60" fill="url(#pattern0_1_2)"/><mask id="mask0_1_2" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="80" width="40" height="40"><circle cx="20" cy="100" r="20" fill="#D9D9D9"/></mask><g mask="url(#mask0_1_2)"><rect y="80" width="80" height="40" fill="#EC3D96"/></g></g>
<defs><filter id="filter0_d_1_2" x="16" y="20" width="68" height="48" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feColorMatrix in="SourceAlpha" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 127 0" result="hardAlpha"/><feOffset dy="4"/><feGaussianBlur stdDeviation="2"/><feComposite in2="hardAlpha" operator="out"/><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.25 0"/><feBlend mode="normal" in2="BackgroundImageFix" result="effect1_dropShadow_1_2"/><feBlend mode="normal" in="SourceGraphic" in2="effect1_dropShadow_1_2" result="shape"/></filter>
<pattern id="pattern0_1_2" patternContentUnits="objectBoundingBox" width="1" height="1"><use xlink:href="#image0_1_2" transform="scale(0.25)"/></pattern><clipPath id="clip0_1_2"><rect width="200" height="120" fill="white"/></clipPath><image id="image0_1_2" width="4" height="4" preserveAspectRatio="none" xlink:href="${PIXEL}"/></defs></svg>`;
  await page.locator('.de-canvas').focus();
  await page.evaluate((text) => { const data = new DataTransfer(); data.setData('text/plain', text); document.querySelector('.de-canvas').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }, svg);
  await page.waitForFunction(() => Object.keys(ed.state.doc.nodes).length > 5);
  const all = await layers(page);
  const frame = all.find((n) => n.type === 'frame');
  assert.deepEqual([frame.clip, frame.width, frame.height], [true, 200, 120]);
  const shadow = all.flatMap((n) => n.effects);
  assert.deepEqual(shadow.map(({ type, y, blur, opacity }) => [type, y, blur, opacity]), [['drop-shadow', 4, 4, 0.25]]);
  assert.ok(all.some((n) => n.fills.some((f) => f.type === 'image')), 'the picture');
  assert.equal(all.filter((n) => n.mask).length, 1);
  await page.context().close();
});
});
