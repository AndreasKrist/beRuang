import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { purgeDeletedItems } from './deletedItems';

/*
 * Uploaded fonts count towards the storage quota, so their files go once nothing uses them.
 * A font that merely isn't used right now (just uploaded, or swapped out and maybe swapped back)
 * gets a grace period; one whose last design was deleted goes straight away.
 */

export const UNUSED_FONT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** Font families named anywhere in a saved design, version, template or library. */
export function collectFontFamilies(json: string): string[] {
  const out = new Set<string>();
  // Backslashes: a library or template can hold a design as JSON inside JSON.
  for (const m of json.matchAll(/"fontFamily\\*"\s*:\s*\\*"([^"\\]{1,120})/g)) {
    out.add(m[1]);
    if (out.size >= 200) break;
  }
  return [...out];
}

/** Removes a font, its file, and whatever quota it was counted against, whoever uploaded it. */
export async function deleteFont(ctx: MutationCtx, font: Doc<'spaceFonts'>): Promise<void> {
  await ctx.db.delete(font._id);
  const files = await ctx.db
    .query('userFiles')
    .withIndex('by_storageId', (q) => q.eq('storageId', font.storageId))
    .collect();
  for (const file of files) await ctx.db.delete(file._id);
  await ctx.storage.delete(font.storageId).catch(() => {});
}

export async function planFontSweep(ctx: MutationCtx, ownerId: string, spaceId: string, freed: string[]): Promise<void> {
  const any = await ctx.db
    .query('spaceFonts')
    .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
    .first();
  if (any) await ctx.scheduler.runAfter(0, internal.fontCleanup.sweepSpace, { ownerId, spaceId, freed });
}

export const sweepSpace = internalMutation({
  args: { ownerId: v.string(), spaceId: v.string(), freed: v.array(v.string()) },
  handler: async (ctx, { ownerId, spaceId, freed }) => {
    const fonts = await ctx.db
      .query('spaceFonts')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
      .collect();
    if (!fonts.length) return;

    // Designs can be large, so older ones that don't list their fonts yet are read a few at a time.
    const again = () => ctx.scheduler.runAfter(0, internal.fontCleanup.sweepSpace, { ownerId, spaceId, freed });
    const designs = await ctx.db
      .query('designs')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
      .collect();
    const unread = designs.find((d) => !d.fontFamilies);
    if (unread) {
      const parts = await ctx.db
        .query('designParts')
        .withIndex('by_owner_design_part', (q) => q.eq('ownerId', ownerId).eq('designId', unread.clientId))
        .collect();
      await ctx.db.patch(unread._id, { fontFamilies: collectFontFamilies(parts.map((p) => p.data).join('')) });
      await again();
      return;
    }

    const used = new Set(designs.flatMap((d) => d.fontFamilies ?? []));
    for (const design of designs) {
      const versions = ctx.db
        .query('designVersions')
        .withIndex('by_owner_design', (q) => q.eq('ownerId', ownerId).eq('designId', design.clientId));
      let read = 0;
      for await (const row of versions) {
        if (!row.fontFamilies) await ctx.db.patch(row._id, { fontFamilies: collectFontFamilies(row.docJson) });
        (row.fontFamilies ?? collectFontFamilies(row.docJson)).forEach((f) => used.add(f));
        if (++read >= 20) break;
      }
      if (fonts.every((f) => used.has(f.family))) break;
    }
    const templates = ctx.db.query('designTemplates').withIndex('by_ownerId', (q) => q.eq('ownerId', ownerId));
    for await (const row of templates) {
      if (fonts.every((f) => used.has(f.family))) break;
      (row.fontFamilies ?? collectFontFamilies(row.payloadJson)).forEach((f) => used.add(f));
    }
    const system = await ctx.db
      .query('spaceDesignSystems')
      .withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', spaceId))
      .first();
    if (system) collectFontFamilies(system.tokensJson + (system.libraryJson ?? '')).forEach((f) => used.add(f));

    const now = Date.now();
    for (const font of fonts) {
      // Without its file it can't be loaded, used or not.
      if (!(await ctx.db.system.get(font.storageId))) await deleteFont(ctx, font);
      else if (used.has(font.family)) {
        if (font.unusedSince) await ctx.db.patch(font._id, { unusedSince: undefined });
      } else if (freed.includes(font.family) || (font.unusedSince && now - font.unusedSince >= UNUSED_FONT_GRACE_MS)) {
        await deleteFont(ctx, font);
      } else if (!font.unusedSince) {
        await ctx.db.patch(font._id, { unusedSince: now });
      }
    }
  },
});

/** Daily: old delete marks, and fonts nothing has used for a while. */
export const daily = internalMutation({
  args: {},
  handler: async (ctx) => {
    await purgeDeletedItems(ctx, Date.now());
    const seen = new Set<string>();
    for (const font of await ctx.db.query('spaceFonts').take(2000)) {
      const key = `${font.ownerId}:${font.spaceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await ctx.scheduler.runAfter(0, internal.fontCleanup.sweepSpace, { ownerId: font.ownerId, spaceId: font.spaceId, freed: [] });
    }
  },
});
