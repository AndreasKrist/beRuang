import { registerHooks } from 'node:module';

/* The editor's own files leave ".ts" out of their imports, which Vite fills in. Node needs a hand with that. */
registerHooks({
  resolve(name, context, next) {
    try { return next(name, context); } catch (e) {
      if (!name.startsWith('.')) throw e;
      return next(`${name}.ts`, context);
    }
  },
});
export const { Editor } = await import('../../src/design/editorStore.ts');
