// @vitest-environment node
// Opt-in: set BEAR_PLAYWRIGHT to the path of an installed Playwright package.
// All API requests go to a throwaway convex-test instance. No backend or key needed.
import { createRequire } from 'node:module';
import { expect, test, vi } from 'vitest';
import { makeFunctionReference } from 'convex/server';
import { api } from '../../convex/_generated/api';
import { fixture, gemini, question } from './bearFixture';

test.skipIf(!process.env.BEAR_PLAYWRIGHT)('Bear in Chromium with disconnected sync and simulated Gemini', async () => {
  const { chromium } = createRequire(import.meta.url)(process.env.BEAR_PLAYWRIGHT!);
  const { createServer } = await import('vite');
  const backend = 'https://127.0.0.1:45993';
  const server = await createServer({
    envFile: false, define: { 'import.meta.env.VITE_CONVEX_URL': JSON.stringify(backend) },
    server: { host: '127.0.0.1', port: 0, hmr: false },
  });
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  const folder = process.env.BEAR_SCREENSHOTS;
  vi.stubEnv('GEMINI_API_KEY', 'test-only');
  const realFetch = globalThis.fetch;
  let expected: Record<string, unknown>;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, init);
    const payload = JSON.parse(String(init.body));
    if (payload.tools) {
      const { name, ...args } = expected;
      return gemini([{ functionCall: { name, args } }]);
    }
    return gemini([{ text: String(init.body).includes('flashcard') ? question : 'React · Dieter Rams' }]);
  });
  try {
    for (const lang of ['en', 'id']) {
      const id = lang === 'id';
      const { t, alice, bob, read } = await fixture();
      const failures: string[] = [];
      async function load(token: string, space: string) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Jakarta', serviceWorkers: 'block' });
        page.setDefaultTimeout(14000);
        page.on('pageerror', (e: Error) => failures.push(e.message));
        await page.addInitScript(({ token, lang }) => {
          localStorage.setItem('beruang_session_token_v1', token);
          localStorage.setItem('beruang:lang', lang);
          localStorage.setItem('beruang:theme', 'system');
        }, { token, lang });
        await page.route('**/*', async (route) => {
          const req = route.request();
          if (req.url().startsWith(server.resolvedUrls!.local[0])) return route.continue();
          if (!req.url().startsWith(backend + '/api/')) return route.abort();
          const { path, args } = req.postDataJSON();
          const fn = makeFunctionReference(path);
          try {
            const value = await t[req.url().split('/').pop()!](fn, args);
            return route.fulfill({ json: { status: 'success', value }, headers: { 'Access-Control-Allow-Origin': '*' } });
          } catch (error) {
            failures.push(path + ' ' + String(error));
            return route.fulfill({ json: { status: 'error', errorMessage: String(error) }, headers: { 'Access-Control-Allow-Origin': '*' } });
          }
        });
        await page.goto(server.resolvedUrls!.local[0] + '?space=' + space + '&view=thoughts');
        return page;
      }
      const [page, second] = await Promise.all([load(alice.token, 'work'), load(bob.token, 'team')]);
      const open = async p => p.locator('.bear-chat-fab').click();
      const send = async (p, message: string, call: Record<string, unknown>) => {
        expected = call;
        await p.locator('.bear-chat-input').fill(message);
        await p.locator('.bear-chat-input').press('Enter');
      };
      async function sizes(stage: string) {
        for (const colorScheme of ['light','dark']) for (const width of [1440,1024,500,390]) {
          await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
          await page.emulateMedia({ colorScheme });
          await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, colorScheme);
          const overflow = await page.evaluate(() => Array.from(document.querySelectorAll(
            '.bear-chat-dialog,.bear-chat-messages,.bear-chat-bubble,.bear-batch,.bear-batch-actions,.bear-chat-starters'
          )).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className));
          expect(overflow).toEqual([]);
          if (folder && ['empty','preview','result'].includes(stage) && [1440,390].includes(width)) {
            await page.screenshot({ path: folder + '/' + [lang,colorScheme,width,stage].join('-') + '.png' });
          }
        }
      }
      const button = (p, name: string) => p.getByRole('button', { name, exact: true }).last();
      const confirm = async p => {
        await button(p, id ? 'Konfirmasi' : 'Confirm').focus();
        await p.keyboard.press('Enter');
      };
      const undo = async p => {
        await button(p, id ? 'Urungkan' : 'Undo').click();
        await p.locator('.bear-batch[data-state="done"]').waitFor({ state: 'hidden' });
      };
      try {
        await open(page);
        await sizes('empty');
        const tomorrow = await page.evaluate(() => {
          const date = new Date();
          date.setDate(date.getDate()+1);
          return date.toLocaleDateString('sv-SE');
        });
        const flows = [
          [id ? 'Buat tugas untuk email Carolyn besok' : 'Make a task to email Carolyn tomorrow',
            { name: 'create_task', title: 'Email Carolyn', dueDate: tomorrow }],
          [id ? 'Ubah daftar Launch jadi kartu Papan' : 'Turn my Launch checklist into Board cards',
            { name: 'create_board_card', checklist: 'Launch' }],
          [id ? 'Beri tag #desain pada 3 catatan Dieter Rams terakhir' : 'Tag my last 3 Dieter Rams notes #design',
            { name: 'add_tags', query: 'Dieter Rams', tags: [id ? 'desain' : 'design'], limit: 3 }],
          [id ? 'Pindahkan catatan Dieter Rams ke Ideas' : 'Move Dieter Rams notes to Ideas',
            { name: 'move_items', query: 'Dieter Rams', targetSpace: 'Ideas' }],
          [id ? 'Kuis aku tentang React' : 'Quiz me on React', { name: 'start_recall', topic: 'React' }],
        ] as const;
        for (const [i, [message, call]] of flows.entries()) {
          console.log(lang, call.name);
          await send(page, message, call);
          await page.locator('.bear-batch[data-state="pending"]').waitFor();
          await sizes(i === 0 ? 'preview' : 'other');
          expect((await read())!.todos).toHaveLength(0);
          await confirm(page);
          if (i === 4) {
            await page.locator('.recall-question').filter({ hasText: 'When do React components update?' }).waitFor();
            await page.keyboard.press('Escape');
            await page.locator('.recall-dialog').waitFor({ state: 'hidden' });
          }
          await page.locator('.bear-batch[data-state="done"]').waitFor();
          const data = (await read())!;
          if (i === 0) expect(data.todos[0].dueDate).toBe(tomorrow);
          if (i === 1) expect(data.canvasItems).toHaveLength(2);
          if (i === 2) expect(data.thoughts.filter(r => r.tags.length)).toHaveLength(3);
          if (i === 3) expect(data.thoughts.filter(r => r.spaceId === 'ideas')).toHaveLength(3);
          await sizes(i === 0 ? 'result' : 'other');
          if (!i) {
            await page.locator('.bear-batch .bear-item-link').click();
            await page.waitForURL(/view=todos/);
            await page.getByText('Email Carolyn', { exact: true }).first().waitFor();
            await open(page);
          }
          if (i === 1) {
            await page.locator('.bear-batch .bear-item-link').first().click();
            await page.waitForURL(/view=moodboard/);
            await page.locator('dialog input[value="Interview Carolyn"]').waitFor();
            await page.keyboard.press('Escape');
            await open(page);
          }
          await undo(page);
          const restored = (await read())!;
          expect(restored.todos.length + restored.canvasItems.length).toBe(0);
          expect(restored.thoughts.every(r => !r.tags.length && r.spaceId !== 'ideas')).toBe(true);
        }
        await send(page, flows[0][0], flows[0][1]);
        await button(page, id ? 'Batal' : 'Cancel').focus();
        await page.keyboard.press('Space');
        await page.locator('.bear-batch').waitFor({ state: 'hidden' });
        expect((await read())!.todos).toHaveLength(0);
        await send(page, id ? 'Hapus semua' : 'Delete my notes', {});
        await page.getByText(id ? /belum bisa menghapus/ : /can’t delete/).waitFor();
        await send(page, id ? 'Cari catatan Injection' : 'Find my Injection note', { name: 'search_notes', query: 'Injection' });
        await page.locator('.bear-item-link').filter({ hasText: 'Injection' }).waitFor();
        expect(await page.locator('.bear-batch').count()).toBe(0);
        await open(second);
        await send(second, id ? 'Beri tag #team di ruang Team' : 'Tag agenda #team in Team', { name: 'add_tags', query: 'agenda', space: 'Team', tags: ['team'] });
        await confirm(second);
        await second.locator('.bear-batch[data-state="done"]').waitFor();
        expect((await read())!.thoughts.find(r => r.title === 'Shared agenda')?.tags).toEqual(['team']);
        await button(second, id ? 'Mulai obrolan baru' : 'Clear chat').click();
        await button(second, id ? 'Perubahan terakhir' : 'Recent changes').click();
        await undo(second);
        expect((await read())!.thoughts.find(r => r.title === 'Shared agenda')?.tags).toEqual([]);
        await t.mutation(api.aiRecap.setUserAiRecapEnabled, { sessionToken: bob.token, enabled: false });
        await second.reload();
        await second.locator('.studio-main').waitFor();
        await second.waitForTimeout(500);
        expect(await second.locator('.bear-chat-fab').count()).toBe(0);
        expect(failures).toEqual([]);
        console.log(lang, 'browser matrix passed');
      } catch (e) {
        console.log(failures, page.url(), (await page.locator('body').innerText()).slice(-1100));
        throw e;
      } finally { await page.close(); await second.close(); }
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await browser.close();
    await server.close();
  }
}, 180000);
