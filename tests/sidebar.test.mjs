import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('sidebar keeps navigation in order when folded and uses a separate mobile drawer', async (t) => {
  const server = await createServer({
    configFile: false,
    envFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { App } = await server.ssrLoadModule('/src/App.tsx');
  const { LocalWorkspaceProvider } = await server.ssrLoadModule('/src/store/WorkspaceContext.tsx');

  // No browser or account needed. Only the saved desktop preference and viewport vary.
  let compact = false;
  let collapsed = false;
  const originalWindow = globalThis.window;
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  });
  globalThis.window = {
    location: new URL('http://localhost/'),
    matchMedia: query => ({ matches: compact && query.includes('max-width') }),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => key === 'beruang:sidebar-collapsed' && collapsed ? 'yes' : null },
  });
  const render = () => renderToStaticMarkup(
    createElement(LocalWorkspaceProvider, { persist: false }, createElement(App))
  );
  const sidebar = html => html.match(/<div id="spaces"[\s\S]*?class="sidebar-footer"/)[0];
  const controls = html => [...sidebar(html).matchAll(/<button [^>]*class="([^"]+)"/g)].map(m => m[1]);

  const expanded = render();
  assert.match(sidebar(expanded), /class="brand-mark"[\s\S]*class="icon-btn sidebar-fold"/);
  assert.match(sidebar(expanded), /sidebar-fold"[^>]*aria-expanded="true"/);
  assert.doesNotMatch(sidebar(expanded), /space-edit-btn"[^>]*inert/);

  collapsed = true;
  const rail = render();
  assert.match(sidebar(rail), /class="brand-mark"[^>]*aria-label="beRuang"/);
  assert.match(rail, /class="app-shell is-rail"/);
  assert.deepEqual(controls(rail), controls(expanded));
  assert.match(sidebar(rail), /sidebar-fold"[^>]*aria-expanded="false"/);
  assert.match(sidebar(rail), /space-nav-btn"[^>]*aria-label="[^"]+"/);
  assert.match(sidebar(rail), /space-edit-btn"[^>]*inert/);

  compact = true;
  const mobile = render();
  assert.doesNotMatch(mobile, /app-shell is-rail|sidebar-fold/);
  assert.match(sidebar(mobile), /<div id="spaces"[^>]*inert/);
  assert.match(mobile, /sidebar-backdrop"[^>]*inert/);
  assert.match(mobile, /mobile-menu-btn"[^>]*aria-expanded="false"/);
});
