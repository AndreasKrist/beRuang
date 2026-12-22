/// <reference types="vite/client" />
import { convexTest } from 'convex-test';
import schema from '../../convex/schema';

export const modules = import.meta.glob('../../convex/**/!(*.*.*)*.*s');
export const start = () => convexTest(schema, modules);
export type T = ReturnType<typeof start>;

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function makeUser(t: T, name: string) {
  const sessionToken = `${name}-session-token-${'x'.repeat(40)}`;
  const tokenHash = await sha256Hex(sessionToken);
  const userId = String(await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: `${name}@test.test`, name, createdAt: Date.now() });
    await ctx.db.insert('sessions', { tokenHash, userId: id, createdAt: Date.now(), expiresAt: Date.now() + 86_400_000 });
    await ctx.db.insert('spaces', { ownerId: String(id), clientId: `space-${name}`, name, accent: 'cobalt', motif: 'arch', createdAt: Date.now() });
    return id;
  }));
  return { sessionToken, userId, spaceId: `space-${name}` };
}
export type User = Awaited<ReturnType<typeof makeUser>>;
