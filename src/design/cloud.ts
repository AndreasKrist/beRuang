import type { LiveNews, PeerRow } from './live';
import { watchLive } from '../utils/liveClient';
import { actionConvexOverHttp, cleanConvexArgs, getConvexHttpBaseUrl, mutateConvexOverHttp, queryConvexOverHttp, type ConvexHttpResult } from '../utils/convexHttpFallback';
import { cutParts } from './model/parts';
import type { BranchInfo, BranchList, DesignCloud, DesignSummary, SavedExport } from './files';

const SLOW = 45_000;

export interface StockPhoto { id: string; title: string; by: string; license: string; licenseUrl: string; source: string; width: number; height: number; thumb: string; image: string }
/** `color` is one of the names in `PHOTO_COLORS`. */
export interface PhotoFilter { source: 'modern' | 'commons'; orientation?: 'landscape' | 'portrait' | 'square'; people?: 'with' | 'without'; color?: string; known?: boolean }
/** `next` is where to go on from, or null at the end. */
export type StockSearch = (query: string, from: number, filter: PhotoFilter) => Promise<{ photos: StockPhoto[]; next: number | null }>;

/** Free photos, looked up by our own server. */
export const stockSearch = (sessionToken: string): StockSearch => async (query, from, filter) => {
  const r = await actionConvexOverHttp<{ photos: StockPhoto[]; next: number | null }>('stockPhotos:search', cleanConvexArgs({ sessionToken, query, from, ...filter }));
  if (!r.ok || !r.value) throw new Error(r.error || 'Network error');
  return r.value;
};

/** A request that is allowed to outlive the page that sends it. */
const goodbye = (path: string, args: Record<string, unknown>): void => {
  void fetch(`${getConvexHttpBaseUrl()}/api/mutation`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `designLive:${path}`, args, format: 'json' }) }).catch(() => {});
};

/** Plain requests instead of live queries: a design is only read when opened, so nothing is re-sent while drawing. */
export function connectCloud(sessionToken: string, shareToken?: string): DesignCloud {
  /** Goes along where a share link counts, for someone who isn't in the space. */
  const link = shareToken ? { shareToken } : {};
  const unwrap = <T>(r: ConvexHttpResult<T>): T => {
    if (!r.ok) throw new Error(r.error || 'Network error');
    return r.value as T;
  };
  const ask = async <T>(path: string, args: Record<string, unknown>, timeout = 12_000) =>
    unwrap(await queryConvexOverHttp<T>(`designs:${path}`, cleanConvexArgs({ sessionToken, ...args }), timeout));
  const tell = async <T>(path: string, args: Record<string, unknown>, timeout = SLOW) =>
    unwrap(await mutateConvexOverHttp<T>(`designs:${path}`, cleanConvexArgs({ sessionToken, ...args }), timeout));

  return {
    list: (spaceId) => ask<DesignSummary[]>('list', { spaceId }, 6_500),
    load: async (id) => {
      const found = await ask<{ spaceId: string; revision: number; parts: string[]; seq?: number; ops?: string[]; farewells?: string[]; branch?: BranchInfo } | null>('load', { ...link, id }, SLOW);
      return found && { spaceId: found.spaceId, revision: found.revision, seq: found.seq, ops: found.ops, farewells: found.farewells, branch: found.branch, doc: JSON.parse(found.parts.join('')) as unknown };
    },
    branches: {
      list: async (designId) => unwrap(await queryConvexOverHttp<BranchList | null>('designBranches:list', cleanConvexArgs({ sessionToken, ...link, designId }), 12_000)),
      create: async ({ doc, ...rest }) => { unwrap(await mutateConvexOverHttp('designBranches:create', cleanConvexArgs({ sessionToken, ...link, ...rest, parts: cutParts(doc) }), SLOW)); },
      base: async (id) => {
        const found = unwrap(await queryConvexOverHttp<{ mainId: string; mergedAt: number | null; parts: string[] } | null>('designBranches:base', cleanConvexArgs({ sessionToken, ...link, id }), SLOW));
        return found && { mainId: found.mainId, mergedAt: found.mergedAt, doc: JSON.parse(found.parts.join('')) as unknown };
      },
      rename: async (id, name) => { unwrap(await mutateConvexOverHttp('designBranches:rename', cleanConvexArgs({ sessionToken, ...link, id, name }), SLOW)); },
      merged: async (id) => unwrap(await mutateConvexOverHttp<{ at: number | null }>('designBranches:merged', cleanConvexArgs({ sessionToken, ...link, id }), SLOW)).at,
      unmerged: async (id, at) => { unwrap(await mutateConvexOverHttp('designBranches:unmerged', cleanConvexArgs({ sessionToken, ...link, id, at }), SLOW)); },
      remove: async (id) => { unwrap(await mutateConvexOverHttp('designBranches:remove', cleanConvexArgs({ sessionToken, id }), SLOW)); },
    },
    save: ({ doc, ...rest }) => tell('save', { ...link, ...rest, parts: cutParts(doc) }),
    live: (designId) => {
      const place = { sessionToken, designId, ...link };
      const send = async <T>(path: string, args: Record<string, unknown>, timeout: number) => unwrap(await mutateConvexOverHttp<T>(`designLive:${path}`, cleanConvexArgs({ ...place, ...args }), timeout));
      return {
        push: (op) => send('push', op, SLOW),
        changes: (after, onData, onError) => watchLive<LiveNews | null>('designLive:changes', { ...place, after }, onData, onError),
        people: (onData) => watchLive<PeerRow[]>('designLive:people', place, onData, () => {}),
        here: async (me) => { await send('here', me, 5_000); },
        pushLast: (op) => goodbye('push', { ...place, ...op, last: true }),
        leave: (clientId) => goodbye('leave', { sessionToken, clientId }),
      };
    },
    remove: async (id) => { await tell('remove', { id }); },
    uploadImage: async (blob) => {
      const url = await tell<string>('uploadUrl', {});
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type || 'image/webp' }, body: blob });
      if (!res.ok) throw new Error('Image upload failed');
      return ((await res.json()) as { storageId: string }).storageId;
    },
    imageUrl: (storageId) => ask<string | null>('imageUrl', { ...link, storageId }),
    savePictures: async (id, pictures) => { await tell('savePictures', { id, pictures }); },
    cardPicture: (cardId, spaceId) => ask<string | null>('cardPicture', { cardId, spaceId }),
    getSpaceTokens: (spaceId) => ask<{ revision: number; tokensJson: string; updatedAt: number } | null>('getSpaceTokens', { spaceId }),
    saveSpaceTokens: (spaceId, tokensJson) => tell<{ revision: number; updatedAt: number }>('saveSpaceTokens', { spaceId, tokensJson }),
    getSpaceLibrary: (spaceId) => ask<{ revision: number; libraryJson: string; updatedAt: number } | null>('getSpaceLibrary', { spaceId }),
    saveSpaceLibrary: (spaceId, libraryJson) => tell<{ revision: number; updatedAt: number }>('saveSpaceLibrary', { spaceId, libraryJson }),
    listVersions: (designId) => ask<{ id: string; name: string; createdByName: string; createdAt: number }[]>('listVersions', { designId }),
    saveVersion: (designId, name, docJson) => tell<{ id: string; name: string; createdByName: string; createdAt: number }>('saveVersion', { designId, name, docJson }),
    loadVersion: (designId, versionId) => ask<{ id: string; name: string; docJson: string; createdAt: number } | null>('loadVersion', { designId, versionId }),
    deleteVersion: async (designId, versionId) => { await tell('deleteVersion', { designId, versionId }); },
    listComments: (designId) => ask('listComments', { ...link, designId }),
    addComment: (designId, pageId, x, y, text) => tell('addComment', { ...link, designId, pageId, x, y, text }),
    replyComment: (designId, commentId, text) => tell('replyComment', { ...link, designId, commentId, text }),
    resolveComment: async (designId, commentId, resolved) => { await tell('resolveComment', { ...link, designId, commentId, resolved }); },
    deleteComment: async (designId, commentId) => { await tell('deleteComment', { ...link, designId, commentId }); },
    getShareLink: (designId) => ask('getShareLink', { designId }),
    createOrUpdateShareLink: (designId, mode, access) => tell('createOrUpdateShareLink', { designId, mode, access }),
    revokeShareLink: async (designId) => { await tell('revokeShareLink', { designId }); },
    listOwnedForBackup: () => ask('listOwnedForBackup', {}, SLOW),
    exportDesignForBackup: (id) => ask('exportDesignForBackup', { id }, SLOW),
    restoreDesignFromBackup: ({ doc, ...rest }) => tell('restoreDesignFromBackup', { ...rest, parts: cutParts(doc) }, SLOW),
    listTemplates: () => ask('listTemplates', {}),
    saveTemplate: (payload) => tell('saveTemplate', payload),
    renameTemplate: (id, name) => tell('renameTemplate', { id, name }),
    deleteTemplate: async (id) => { await tell('deleteTemplate', { id }); },
    listSpaceFonts: (spaceId) => ask('listSpaceFonts', { spaceId }),
    uploadSpaceFont: async ({ spaceId, id, family, format, blob }) => {
      const url = await tell<string>('uploadUrl', {});
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
      if (!res.ok) throw new Error('Font upload failed');
      const { storageId } = (await res.json()) as { storageId: string };
      return tell('registerSpaceFont', { spaceId, id, family, format, storageId });
    },
    searchPhotos: stockSearch(sessionToken),
    exports: (designId) => {
      const send = async <T>(path: string, args: Record<string, unknown>) => unwrap(await mutateConvexOverHttp<T>(`designExports:${path}`, { sessionToken, designId, ...args }));
      return {
        list: async () => unwrap(await queryConvexOverHttp<SavedExport[]>('designExports:list', { sessionToken, designId })),
        save: async (file, about) => {
          const res = await fetch(await tell<string>('uploadUrl', {}), { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
          if (!res.ok) throw new Error('Upload failed');
          return send('save', { storageId: ((await res.json()) as { storageId: string }).storageId, ...about });
        },
        remove: async (id) => { await send('remove', { id }); },
      };
    },
    deleteSpaceFont: async (spaceId, id) => { await tell('deleteSpaceFont', { spaceId, id }); },
  };
}
