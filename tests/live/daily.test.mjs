import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { newPage, openBrowser, serve, violations } from '../a11y/browser.mjs';
import { missingBackend, startBackend } from './backend.mjs';

/* A day with notes, tasks and the board, in a real browser on a real backend: what someone types is what is saved. */

const SPACE = 'home-space'; const WORK = 'work-space';
const pad = (n) => String(n).padStart(2, '0');
const day = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The next Monday, or today when it is one. */
const monday = () => day((8 - new Date().getDay()) % 7);

describe('every day', { concurrency: 1, skip: missingBackend() ?? false }, () => {
  let browser; let server; let backend; let token; let page;
  const saved = async (kind) => (await backend.query('workspace:getWorkspace', { sessionToken: token }))[kind];
  const until = async (what, look) => { let last; for (let i = 0; i < 50; i++) { last = await look(); if (last) return last; await new Promise((r) => setTimeout(r, 200)); } return assert.fail(`never happened: ${what}`); };
  const task = (title) => until(`the task “${title}”`, async () => (await saved('todos')).find((t) => t.title === title && !t.done));
  const go = async (where, options) => { const p = options ? await newPage(browser, `${server.url}/${where}`, { token, ...options }) : page; if (!options) await p.goto(`${server.url}/${where}`, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('main, .home-layout'); return p; };
  const none = (found) => assert.equal(found.length, 0, `\n${found.join('\n')}`);
  const inChrome = (name, fn) => test(name, { timeout: 90_000 }, async (t) => (browser ? fn(t) : t.skip('needs Chrome or Edge')));

  before(async () => {
    [browser, backend] = await Promise.all([openBrowser(), startBackend()]);
    if (!browser) return;
    server = await serve(backend.url);
    token = (await backend.mutation('auth:registerWithEmail', { name: 'Ana', email: 'ana@example.test', password: `made-up-${crypto.randomUUID()}` })).sessionToken;
    for (const [id, name] of [[SPACE, 'Rumah'], [WORK, 'Kerja']]) await backend.mutation('workspace:upsertSpace', { sessionToken: token, id, name, accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    await backend.mutation('auth:completeOnboarding', { sessionToken: token });
    await backend.mutation('auth:setLanguage', { sessionToken: token, language: 'id' });
    await backend.mutation('workspace:upsertThought', { sessionToken: token, id: 'th-work', spaceId: WORK, title: 'Catatan kerja', body: 'halo', tags: [], pinned: false });
    page = await newPage(browser, `${server.url}/?view=todos&space=${SPACE}`, { token, lang: 'id' });
  }, { timeout: 170_000 });
  after(async () => { await browser?.close(); await server?.close(); await backend?.stop(); });

  const lit = () => page.locator('.todo-composer .chip.is-on').allInnerTexts();
  const nothingOpen = () => page.waitForFunction(() => !document.querySelector('.popover, dialog[open]'));

  inChrome('a task from words, shown before it is saved, and taken back with one click', async () => {
    const line = page.locator('.todo-composer__input');
    await line.fill('kirim laporan besok jam 3');
    assert.deepEqual(await lit(), ['Besok', '15:00']);
    await line.press('Enter');
    const report = await task('kirim laporan');
    assert.deepEqual([report.dueDate, report.dueTime], [day(1), '15:00']);
    await page.waitForSelector('.due-pill:has-text("Besok, 15:00")');

    await line.fill('baca buku senin');
    assert.deepEqual(await lit(), [monday() === day() ? 'Hari ini' : monday() === day(1) ? 'Besok' : await page.locator('.todo-composer .chip.is-on').innerText()]);
    await page.locator('.todo-composer .chip.is-on').getByRole('button', { name: 'Jangan diatur' }).click();
    assert.deepEqual(await lit(), []);
    await line.press('Enter');
    assert.equal((await task('baca buku senin')).dueDate, undefined);
  });

  inChrome('the same task with the buttons only, on every width', async () => {
    // Tomorrow is the first time, and after that it is every Monday.
    const wanted = day(1);
    for (const width of [390, 500, 768, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      const chips = page.locator('.todo-composer');
      const height = (await chips.boundingBox()).height;
      const title = `kirim laporan ${width}`;
      await chips.locator('.todo-composer__input').fill(title);
      const near = async (button) => {
        const [at, box] = [await button.boundingBox(), await page.locator(width < 768 ? 'dialog[open]' : '.popover').boundingBox()];
        if (width < 768) assert.ok(Math.abs(box.y + box.height - 860) < 2 && box.width === width, 'a sheet from the bottom');
        else assert.ok(Math.abs(box.x - at.x) < 330 && (Math.abs(box.y - at.y - at.height - 6) < 2 || Math.abs(box.y + box.height + 6 - at.y) < 2), 'at its button');
      };
      await chips.getByRole('button', { name: 'Besok' }).click();
      const [time, repeat, pick] = [chips.getByRole('button', { name: /^Jam/ }), chips.getByRole('button', { name: /^Ulang/ }), chips.getByRole('button', { name: 'Pilih tanggal' })];
      await time.click(); await near(time);
      await page.getByRole('dialog', { name: 'Jam' }).getByRole('button', { name: '15:00' }).click();
      await nothingOpen();
      await repeat.click(); await near(repeat);
      const days = page.getByRole('dialog', { name: 'Ulang' });
      await days.getByRole('button', { name: 'Senin' }).click();
      await days.getByRole('button', { name: 'Selesai' }).click();
      await nothingOpen();
      const flag = chips.getByRole('button', { name: /^Prioritas/ });
      await flag.click(); await near(flag);
      await page.keyboard.press('Escape');
      await nothingOpen();
      await flag.click();
      await page.getByRole('dialog', { name: 'Prioritas' }).getByRole('button', { name: 'Penting' }).click();
      assert.equal((await chips.boundingBox()).height, height, 'nothing jumps');
      if (width === 1440) { await pick.click(); await page.mouse.click(700, 700); await nothingOpen(); } else assert.ok(await pick.count() < 2);
      await chips.locator('.todo-composer__input').press('Enter');
      const made = await task(title);
      assert.deepEqual([made.dueDate, made.dueTime, made.repeat, made.priority], [wanted, '15:00', 'weekly:1', 'high'], String(width));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
    }
    await page.locator('.todo-composer__input').fill('kirim laporan besok jam 3 tiap senin');
    assert.deepEqual(await lit(), ['Besok', '15:00', 'Tiap Senin']);
    await page.locator('.todo-composer__input').press('Enter');
    const typed = await until('typed', async () => (await saved('todos')).find((t) => t.title === 'kirim laporan' && t.repeat));
    assert.deepEqual([typed.dueDate, typed.dueTime, typed.repeat], [wanted, '15:00', 'weekly:1']);
  });

  inChrome('one that comes back: the tick makes next week’s, and undo takes it away', async () => {
    await page.locator('.todo-composer__input').fill('olahraga tiap senin');
    await page.locator('.todo-composer__input').press('Enter');
    const first = await task('olahraga');
    assert.deepEqual([first.repeat, first.dueDate], ['weekly:1', monday()]);
    await page.getByRole('checkbox', { name: 'olahraga' }).click();
    const next = await until('next week’s', async () => (await saved('todos')).find((t) => t.title === 'olahraga' && !t.done && t.id !== first.id));
    assert.equal(Math.round((Date.parse(next.dueDate) - Date.parse(first.dueDate)) / 86_400_000), 7);
    await page.locator('.toast button, [role=status] button').filter({ hasText: 'Urungkan' }).click();
    await until('only the first again', async () => { const all = (await saved('todos')).filter((t) => t.title === 'olahraga'); return all.length === 1 && !all[0].done; });
  });

  inChrome('time, note and sub-tasks in the options, for everyone', async () => {
    const row = page.locator('.todo-row', { has: page.getByRole('checkbox', { name: 'baca buku senin' }) });
    const options = row.locator('.todo-row__options');
    await options.click();
    await row.getByRole('button', { name: 'Jam', exact: true }).click();
    await page.getByRole('textbox', { name: 'Jam', exact: true }).fill('0930');
    await page.keyboard.press('Escape');
    await row.getByRole('textbox', { name: 'Catatan' }).fill('bab tiga');
    await row.locator('.subtask-add').click();
    await page.keyboard.type('cari bukunya');
    await page.keyboard.press('Enter');
    await page.keyboard.type('baca');
    await row.locator('.subtasks .todo-check').first().click();
    const t = await until('all of it', async () => (await saved('todos')).find((x) => x.title === 'baca buku senin' && x.subtasks?.[0]?.done && x.subtasks[1]?.title === 'baca' && x.note));
    assert.deepEqual([t.dueTime, t.note, t.subtasks.map((s) => s.title)], ['09:30', 'bab tiga', ['cari bukunya', 'baca']]);
    assert.ok(t.dueDate, 'a time brings a day');
    // A row without words is only a place to type.
    await row.locator('.subtask-add').click();
    assert.equal(await row.locator('.subtask__title').count(), 3);
    assert.match(await row.locator('.todo-row__meta').innerText(), /1\/2/);
    await page.keyboard.press('Enter');
    assert.equal(await row.locator('.subtask__title').count(), 2, 'Enter in an empty one closes it');
    await row.locator('.subtask__title').last().fill('');
    await page.keyboard.type('baca lagi');
    await until('two with words', async () => { const x = (await saved('todos')).find((y) => y.id === t.id); return x.subtasks.map((s) => s.title).join() === 'cari bukunya,baca lagi'; });
    // Escape, a click elsewhere and the button all close the options, and a picker in them closes first.
    const shown = row.locator('.todo-edit');
    await row.getByRole('button', { name: /^Ulang/ }).click();
    await page.keyboard.press('Escape');
    assert.ok(await shown.isVisible());
    await page.keyboard.press('Escape');
    await shown.waitFor({ state: 'detached' });
    assert.ok(await options.evaluate((el) => el === document.activeElement));
    for (const close of [() => page.mouse.click(1420, 700), () => row.getByRole('button', { name: 'Selesai' }).click()]) { await options.click(); await shown.waitFor(); await close(); await shown.waitFor({ state: 'detached' }); }
    await options.click();
    const found = await violations(page, 'tasks with the options open');
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(300);
    const sheet = page.getByRole('dialog', { name: 'Opsi tugas' });
    await sheet.getByRole('textbox', { name: 'Judul tugas' }).waitFor();
    found.push(...await violations(page, 'tasks, small'));
    for (const close of [() => page.keyboard.press('Escape'), () => page.mouse.click(200, 8), () => sheet.getByRole('button', { name: 'Selesai', exact: true }).click()]) { await close(); await sheet.waitFor({ state: 'detached' }); if (close.toString().includes('Selesai')) break; await options.click(); await sheet.waitFor(); }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
    await page.setViewportSize({ width: 1440, height: 900 });
    none(found);
  });

  inChrome('a reminder in the app when the time comes, once', async () => {
    const at = new Date(Date.now() + 60_000 - (Date.now() % 60_000));
    // Too close to the minute to be made before it.
    if (at.getTime() - Date.now() < 4_000) { await page.waitForTimeout(5_000); at.setMinutes(at.getMinutes() + 1); }
    const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    await backend.mutation('workspace:upsertTodo', { sessionToken: token, id: 'soon', spaceId: SPACE, title: 'minum air', done: false, priority: 'medium', dueDate: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, dueTime: time, createdAt: 1 });
    await page.getByText(`${time} · minum air`).waitFor({ timeout: 80_000 });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('beruang:reminded')).length), 1);
  });

  inChrome('N, T and / from anywhere, but not while typing', async () => {
    await go('');
    await page.waitForSelector('.home-layout');
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await page.keyboard.press('t');
    await page.getByRole('dialog', { name: 'Tugas baru' }).waitFor();
    await page.keyboard.type('telepon notaris lusa');
    const found = await violations(page, 'new task');
    await page.keyboard.press('Enter');
    assert.equal((await task('telepon notaris')).dueDate, day(2));
    await page.keyboard.press('n');
    await page.getByRole('dialog', { name: 'Tangkap pikiran' }).waitFor();
    await page.keyboard.type('todo: bayar pajak besok');
    await page.getByRole('button', { name: 'Simpan tugas' }).click();
    assert.equal((await task('bayar pajak')).dueDate, day(1));
    await page.waitForSelector('dialog[open]', { state: 'detached' });
    await page.keyboard.press('/');
    await page.locator('.find-input input').waitFor();
    await page.keyboard.type('todo: beli kopi besok');
    assert.match(await page.locator('.find-guess').innerText(), /Besok.*beli kopi/s);
    found.push(...await violations(page, 'find, a task'));
    await page.keyboard.press('Enter');
    assert.equal((await task('beli kopi')).dueDate, day(1));
    // On Home there is a line for today.
    const line = page.locator('.home-add-task input');
    await line.click();
    await page.keyboard.type('nt/');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await line.fill('siram tanaman');
    await line.press('Enter');
    assert.equal((await task('siram tanaman')).dueDate, day());
    found.push(...await violations(page, 'home'));
    await page.locator('.guide-trigger').first().click();
    await page.getByText('Pintasan keyboard').waitFor();
    found.push(...await violations(page, 'how it works'));
    await page.keyboard.press('Escape');
    none(found);
  });

  inChrome('the shortcuts of the app icon open right where something can be typed', async () => {
    for (const [what, name] of [['task', 'Tugas baru'], ['thought', 'Tangkap pikiran']]) {
      const p = await go(`?new=${what}`, { lang: 'id', width: 390, height: 800 });
      await p.getByRole('dialog', { name }).waitFor();
      assert.ok(await p.evaluate(() => /INPUT|TEXTAREA/.test(document.activeElement.tagName)));
      assert.equal(new URL(p.url()).search, '');
      await p.context().close();
    }
  });

  const paste = (p, { text = '', image = false }) => p.evaluate(async ([t, img]) => {
    const data = new DataTransfer();
    if (t) data.setData('text/plain', t);
    if (img) {
      const c = new OffscreenCanvas(300, 200); const g = c.getContext('2d'); g.fillStyle = '#FF5626'; g.fillRect(0, 0, 300, 200);
      data.items.add(new File([await c.convertToBlob({ type: 'image/png' })], 'image.png', { type: 'image/png' }));
    }
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [text, image]);
  const card = (what, look) => until(what, async () => (await saved('canvasItems')).find(look));

  inChrome('pasting on the board and the canvas', async () => {
    await go(`?view=moodboard&space=${SPACE}`);
    await page.waitForSelector('.moodboard-layout');
    await paste(page, { image: true });
    const photo = await card('a photo card', (c) => c.kind === 'image');
    assert.ok(photo.storageId && photo.imageUrl.startsWith('http'));
    assert.match((await fetch(photo.imageUrl)).headers.get('content-type'), /webp/);
    await paste(page, { text: 'https://example.com/ide' });
    await card('a link card', (c) => c.linkUrl === 'https://example.com/ide');
    await paste(page, { text: 'warna senja di Bandung' });
    await until('a thought', async () => (await saved('thoughts')).find((t) => t.body === 'warna senja di Bandung'));
    // Cells of a spreadsheet: the words, not their picture.
    await go(`?view=canvas&space=${SPACE}`);
    await page.waitForSelector('.canvas-layout, .canvas-stage, .canvas-viewport');
    await page.waitForTimeout(500);
    await paste(page, { text: 'kopi\t12.000', image: true });
    await card('a sticky', (c) => c.kind === 'sticky' && c.content === 'kopi\t12.000');
    // In a field the words go into the field.
    const before = (await saved('canvasItems')).length;
    await page.evaluate(() => { const f = document.createElement('div'); f.contentEditable = 'true'; f.id = 'field'; document.body.append(f); const d = new DataTransfer(); d.setData('text/plain', 'x'); f.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); f.remove(); });
    await page.waitForTimeout(800);
    assert.equal((await saved('canvasItems')).length, before);
  });

  inChrome('cards in an order of their own, by mouse and keyboard, still there after a reload', async () => {
    for (let i = 0; i < 4; i++) await backend.mutation('workspace:upsertCanvasItem', { sessionToken: token, id: `ci-${(Date.now() + 1000 + i).toString(36)}-c${i}`, spaceId: WORK, kind: 'swatch', x: 0, y: 0, width: 260, height: 180, zIndex: 1, tone: 'paper', title: `Kartu ${i}`, content: '', swatches: ['#2653F5'], tags: [], updatedAt: 1 });
    await go(`?view=moodboard&space=${WORK}`);
    const order = () => page.locator('.masonry-pin h3').allInnerTexts();
    await until('all cards', async () => (await order()).length === 4);
    assert.deepEqual(await order(), ['Kartu 3', 'Kartu 2', 'Kartu 1', 'Kartu 0']);
    const grip = (n) => page.locator('.masonry-pin', { hasText: `Kartu ${n}` }).locator('.pin-grip');
    const from = await grip(0).boundingBox(); const to = await page.locator('.masonry-pin', { hasText: 'Kartu 3' }).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 6 });
    await page.mouse.move(to.x + 20, to.y + 30, { steps: 4 });
    await page.mouse.up();
    assert.deepEqual(await order(), ['Kartu 0', 'Kartu 3', 'Kartu 2', 'Kartu 1']);
    await grip(1).focus();
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(100);
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(await order(), ['Kartu 0', 'Kartu 1', 'Kartu 3', 'Kartu 2']);
    assert.match(await page.evaluate(() => document.activeElement.className), /pin-grip/);
    await until('saved', async () => (await saved('canvasItems')).filter((c) => c.boardOrder !== undefined).length === 2);
    const found = await violations(page, 'board');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await until('all cards again', async () => (await order()).length === 4);
    assert.deepEqual(await order(), ['Kartu 0', 'Kartu 1', 'Kartu 3', 'Kartu 2']);
    none(found);
  });

  inChrome('thoughts on every width: two ways to start one, pickers at their button, and nothing sticks out', async () => {
    const EMPTY = 'empty-space';
    await backend.mutation('workspace:upsertSpace', { sessionToken: token, id: EMPTY, name: 'Kosong', accent: 'mint', motif: 'wave', createdAt: Date.now() });
    await backend.mutation('workspace:upsertThought', { sessionToken: token, id: 'th-tag', spaceId: SPACE, title: '', body: 'Tombol yang sama #ux', tags: ['ux'], pinned: false });
    for (const width of [390, 500, 768, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      for (const where of ['', `?view=todos&space=${SPACE}`, `?view=moodboard&space=${SPACE}`, `?view=canvas&space=${SPACE}`, '#settings', `?view=thoughts&space=${EMPTY}`]) {
        await page.goto('about:blank');
        await page.goto(`${server.url}/${where}`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.home-layout, .todos-layout, .moodboard-layout, .canvas-shell, .settings-layout, .thoughts-layout');
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where || 'home'} sticks out at ${width}`);
      }
      const names = await page.locator('main button:visible').allInnerTexts();
      assert.deepEqual(names.filter((n) => /Pikiran baru|Tangkap|Simpan/.test(n)).map((n) => n.trim()), ['Pikiran baru', 'Simpan']);
      assert.equal(await page.locator('.topbar-capture-btn').count(), 0);
      if (width === 1440) {
        const [pane, said] = [await page.locator('.note-editor-pane').boundingBox(), await page.getByText('Pilih pikiran di kiri').boundingBox()];
        assert.ok(Math.abs(pane.x + pane.width / 2 - said.x - said.width / 2) < 4 && Math.abs(pane.y + pane.height / 2 - said.y - said.height / 2) < 4, 'in the middle');
      }
      await page.goto(`${server.url}/?view=thoughts&space=${SPACE}&note=th-tag`, { waitUntil: 'domcontentloaded' });
      await page.locator('.thought-editor').waitFor();
      assert.equal(await page.locator('.note-page .tag-pill').count(), 0, 'a tag in the text isn’t there twice');
      for (const name of ['Opsi', 'Hubungan', 'Tag']) {
        const button = page.locator('.thought-editor').getByRole('button', { name, exact: true });
        await button.click();
        const [at, box] = [await button.boundingBox(), await page.locator(width < 768 ? 'dialog[open]' : '.popover').boundingBox()];
        if (width < 768) assert.ok(Math.abs(box.y + box.height - 860) < 2, 'a sheet from the bottom');
        else assert.ok(Math.abs(box.y - at.y - at.height - 6) < 2 || Math.abs(box.y + box.height + 6 - at.y) < 2, `${name} at its button`);
        await page.keyboard.press('Escape');
        await nothingOpen();
      }
    }
    await page.getByRole('button', { name: 'Opsi', exact: true }).click();
    await page.getByRole('button', { name: 'Duplikat' }).click();
    const copy = await until('the copy', async () => (await saved('thoughts')).find((t) => t.body === 'Tombol yang sama #ux' && t.id !== 'th-tag'));
    await page.waitForFunction((id) => new URL(location.href).searchParams.get('note') === id, copy.id);
    await page.getByRole('button', { name: 'Opsi', exact: true }).click();
    await page.getByRole('button', { name: /Pindah ke ruang/ }).click();
    await page.getByRole('dialog', { name: 'Pindah ke ruang' }).getByRole('button', { name: 'Kerja' }).click();
    await until('moved', async () => (await saved('thoughts')).find((t) => t.id === copy.id)?.spaceId === WORK);
    await page.locator('.studio-toast button').click();
    await until('and back', async () => (await saved('thoughts')).find((t) => t.id === copy.id)?.spaceId === SPACE);
  });

  inChrome('several links in a row on the Board', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go(`?view=moodboard&space=empty-space`);
    await page.getByRole('button', { name: 'Tautan', exact: true }).click();
    const field = page.locator('.link-composer input');
    for (const url of ['https://example.com/satu', 'https://example.com/dua']) {
      await field.fill(url);
      await field.press('Enter');
      await card(url, (c) => c.linkUrl === url);
      await page.waitForFunction(() => document.querySelector('.link-composer input')?.value === '');
    }
    assert.ok(await field.evaluate((el) => el === document.activeElement), 'ready for the next one');
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });
  });

  inChrome('on a phone: a link goes where someone is, Design is below its space, and messages cover nothing', async () => {
    for (const width of [390, 500]) {
      const p = await go(`?view=moodboard&space=${WORK}`, { lang: 'id', width, height: 860 });
      const add = async () => { await p.getByRole('button', { name: 'Tambah', exact: true }).first().click(); return p.getByRole('menuitem', { name: /^Tautan/ }); };
      let link = await add();
      assert.match(await link.innerText(), /Masuk ke Papan/);
      await link.click();
      await p.locator('.link-composer input').waitFor();
      await p.waitForFunction(() => document.activeElement?.closest('.link-composer'));
      const url = `https://example.com/papan-${width}`;
      await p.keyboard.type(url); await p.keyboard.press('Enter');
      await card('the card', (c) => c.linkUrl === url);
      // Titles of cards have the whole width: two rows are enough for this one.
      await backend.mutation('workspace:upsertCanvasItem', { sessionToken: token, id: `long-${width}`, spaceId: WORK, kind: 'link', x: 0, y: 0, width: 260, height: 180, zIndex: 1, tone: 'orchid', title: 'Contoh judul tautan', content: url, linkUrl: url, tags: [], updatedAt: 1 });
      const title = p.locator(`[data-card="long-${width}"] h3`);
      await title.waitFor();
      assert.ok(await title.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) < 2.9, 'at most two rows');
      await p.goto(`${server.url}/?view=todos&space=${WORK}`);
      await p.locator('.todos-layout').waitFor();
      link = await add();
      assert.match(await link.innerText(), /Masuk ke Pikiran/);
      await link.click();
      await p.getByRole('dialog', { name: 'Tangkap pikiran' }).waitFor();
      await p.waitForFunction(() => document.activeElement?.type === 'url');
      await p.keyboard.press('Escape');
      await p.locator('.capture-overlay').waitFor({ state: 'detached' });

      await p.locator('.todo-composer__input').fill(`hapus aku ${width}`);
      await p.keyboard.press('Enter');
      await p.locator('.todo-row', { has: p.getByRole('checkbox', { name: `hapus aku ${width}` }) }).locator('.todo-check').click();
      await p.locator('.studio-toast').waitFor();
      await p.locator('.mobile-menu-btn').click();
      const drawer = p.locator('.studio-sidebar.is-open');
      const [design, current, other] = [await drawer.getByRole('button', { name: 'Desain · Kerja' }).boundingBox(), await drawer.locator('.space-nav-row.is-current').boundingBox(), await drawer.locator('.home-nav-btn').count()];
      assert.ok(design.y >= current.y + current.height - 1 && design.y - current.y - current.height < 12, 'right below the open space');
      assert.equal(other, 1);
      await p.waitForTimeout(400);
      const over = await p.evaluate(() => {
        const t = document.querySelector('.studio-toast').getBoundingClientRect();
        return [...document.querySelectorAll('.sidebar-footer, .space-list, .sidebar-brand')].filter((el) => { const r = el.getBoundingClientRect(); return r.top < t.bottom - 1 && r.bottom > t.top + 1; }).map((el) => el.className);
      });
      assert.deepEqual(over, [], 'the message covers nothing');
      none(await violations(p, `the menu, ${width}`));

      await p.goto(`${server.url}/?view=thoughts&space=${WORK}&note=th-work`);
      const tools = p.locator('.note-tools');
      await tools.waitFor();
      assert.equal(new Set(await tools.locator('button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)))).size, 1, 'one row');
      await tools.getByRole('button', { name: 'Hubungan' }).click();
      await p.getByRole('dialog', { name: 'Hubungan' }).waitFor();
      await p.context().close();
    }
  });

  inChrome('thoughts of all spaces in one list', async () => {
    await go(`?view=thoughts&space=${SPACE}`);
    await page.waitForSelector('.notes-list');
    assert.equal(await page.getByText('Catatan kerja').count(), 0);
    await page.getByRole('button', { name: 'Semua ruang' }).click();
    await page.locator('.thought-card', { hasText: 'Catatan kerja' }).click();
    assert.match(await page.locator('.thought-card', { hasText: 'Catatan kerja' }).innerText(), /Kerja/);
    await page.locator('[data-row="0"] textarea').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' dunia');
    // Going to another field saves at once.
    await page.locator('.notes-list-pane input[type=search]').click();
    const t = await until('the change', async () => (await saved('thoughts')).find((x) => x.id === 'th-work' && x.body === 'halo dunia'));
    assert.equal(t.spaceId, WORK);
    none(await violations(page, 'thoughts of all spaces'));
  });
});
