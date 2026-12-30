import { v } from 'convex/values';
import { freeSpot } from '../src/utils/canvasGeometry';
import { randomHex } from './auth';
import { changes, itemUrl, oneLine, ownSpace, printOf, record, refuse, roomFor, tail, webAddress } from './claudeChanges';
import { sanitizeTags } from './workspace';

/* A connected Claude puts cards on the Board. Pictures aren't part of it, and a link is never opened from here: the app looks it up when the card is seen. */

const COLOR = /^#[0-9a-f]{6}$/i;
/** The sizes and colors the app gives these cards itself. */
const LOOKS = {
  note: { kind: 'ui_snippet', width: 320, height: 240, tone: 'paper' },
  link: { kind: 'link', width: 296, height: 210, tone: 'orchid' },
  color: { kind: 'swatch', width: 332, height: 196, tone: 'paper' },
} as const;

const text = v.optional(v.string());
export const addCard = changes('addCards', {
  space_id: v.string(), kind: v.union(v.literal('note'), v.literal('link'), v.literal('color')), title: text, content: text, link_url: text, swatches: v.optional(v.array(v.string())), collection: text, tags: v.optional(v.array(v.string())),
}, async (ctx, who, a) => {
  const { ownerId, connection } = who;
  const space = await ownSpace(ctx, who, a.space_id);
  const title = oneLine(a.title ?? '').slice(0, 200);
  const content = a.content?.trim() ?? '';
  const colors = a.swatches ?? [];
  if (a.kind === 'link' && !a.link_url?.trim()) refuse('A link card needs link_url.');
  if (a.kind === 'color' && !colors.length) refuse('A color card needs swatches, like ["#2653F5", "#FFC928"].');
  if (a.kind === 'note' && !title && !content) refuse('A note card needs a title or content.');
  if (a.kind !== 'link' && a.link_url) refuse(`link_url only goes with kind "link", not with "${a.kind}".`);
  if (a.kind !== 'color' && colors.length) refuse(`swatches only go with kind "color", not with "${a.kind}".`);
  const wrong = colors.find((c) => !COLOR.test(c));
  if (wrong) refuse(`"${wrong}" is not a color. Write it as #RRGGBB.`);
  const url = a.kind === 'link' ? webAddress(a.link_url!) : undefined;
  await roomFor(ctx, who, 'canvasItems', (l) => l.maxCanvasItems);

  const look = LOOKS[a.kind];
  // The same cards are on the canvas, where they need a free place. The newest ones are where someone works.
  const near = await ctx.db.query('canvasItems').withIndex('by_owner_spaceId', (q) => q.eq('ownerId', ownerId).eq('spaceId', space.clientId)).order('desc').take(30);
  const now = Date.now();
  const card = {
    // New cards are on top of the Board by the time in their id, and the order someone made stays (`boardOrder.ts`).
    ownerId, clientId: `ci-${now.toString(36)}-${randomHex(5)}`, spaceId: space.clientId, ...look, ...freeSpot(near.map((c) => ({ x: c.x, y: c.y, width: c.width, height: c.height })), look.width, look.height),
    zIndex: Math.min(100_000, near.reduce((top, c) => Math.max(top, c.zIndex), 0) + 1),
    title: title || (url ? new URL(url).hostname.replace(/^www\./, '') : ''), content: url && !content ? url : content, linkUrl: url, swatches: colors.length ? colors : undefined,
    tags: [...new Set(sanitizeTags(a.tags ?? []))], collection: oneLine(a.collection ?? '').slice(0, 60) || undefined, updatedAt: now, byClaude: { connectionId: connection._id, name: connection.clientName, at: now },
  };
  await ctx.db.insert('canvasItems', card);
  // The app may still find a better title for a link that came without one. That isn't a change by the person.
  const untitled = Boolean(url && !title);
  const action = String(await record(ctx, who, who.callHash, { tool: 'add_board_card', targetKind: 'canvas_item', targetId: card.clientId, spaceId: card.spaceId, title: card.title || content.slice(0, 80), after: { print: await printOf(card, untitled), untitled } }));
  return {
    text: `Added a ${a.kind} card${card.title ? ` **${card.title}**` : ''} (card id: ${card.clientId}) to the Board of ${space.name}. ${itemUrl('canvas_item', card.clientId, card.spaceId)}\n${tail(action)}`,
    about: { action_id: action, card: { id: card.clientId, kind: a.kind, title: card.title || undefined, url: itemUrl('canvas_item', card.clientId, card.spaceId), space_id: card.spaceId } },
  };
});
