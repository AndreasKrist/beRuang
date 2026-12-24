import { createStore } from 'zustand/vanilla';
import { serverMessage } from '../utils/friendlyError';
import { compressImageToWebP } from '../utils/imageCompress';
import { isPlanLimitMessage } from '../utils/planLimits';
import { builtinImage } from './builtins';
import { localDesigns, localImages, type LocalDesign } from './localDb';
import { pictureKey } from './link';
import { createDocument, Edit, newId, packDocument, parseDocument } from './model/document';
import type { StockSearch } from './cloud';
import { assemble, type LiveLink, type LiveStart } from './live';
import { applyPatch, diffDocs } from './model/patch';
import type { SpaceComponentLibrary } from './model/library';
import { createDocumentFromTemplate, type DesignTemplate } from './model/templates';
import {
  FONT_MIME_BY_FORMAT,
  MAX_CUSTOM_FONT_BYTES,
  pickFontName,
  validateFontUpload,
  type CustomFontFormat,
  type CustomFontRecord,
} from './model/customFonts';
import { insertStarterKitItem, type StarterKitId } from './model/starterKit';
import { emptyStyles } from './model/styles';
import type { DesignDocument, DesignImage, DesignStyles } from './model/types';
import type { SaveStatus } from './ui/DesignEditor';

export interface SpaceTokensSnapshot {
  revision: number;
  styles: DesignStyles;
  updatedAt: number;
}

export interface DesignVersionSummary {
  id: string;
  name: string;
  createdByName: string;
  createdAt: number;
}

export interface DesignCommentReply {
  id: string;
  text: string;
  authorName: string;
  createdAt: number;
}

export interface DesignCommentThread {
  id: string;
  pageId: string;
  x: number;
  y: number;
  text: string;
  authorName: string;
  resolved: boolean;
  /** False for what a guest may only answer. */
  canRemove?: boolean;
  replies: DesignCommentReply[];
  createdAt: number;
}

/** What someone with the link may do. Commenting and editing also need an account. */
export type ShareAccess = 'view' | 'comment' | 'edit';
export interface DesignShareLink {
  token: string;
  mode: 'design' | 'prototype';
  access: ShareAccess;
  updatedAt: number;
}

export interface DesignSummary {
  id: string;
  spaceId: string;
  name: string;
  updatedAt: number;
  revision: number;
  /** Small picture for the list. */
  preview: string | null;
}

export interface BranchInfo { of: string; name: string; mergedAt: number | null }
export interface BranchList { main: { id: string; name: string; updatedAt: number }; branches: { id: string; name: string; by: string; createdAt: number; updatedAt: number; mergedAt: number | null }[] }
/** What the window for branches can do with the open design. */
export interface BranchesApi {
  openId: string;
  list: () => Promise<BranchList | null>;
  /** Makes a branch of the open design and returns its id. */
  create: (name: string, doc: DesignDocument) => Promise<string>;
  /** Closes what is open and opens this one. */
  open: (id: string) => void;
  base: (id: string) => Promise<{ mainId: string; mergedAt: number | null; doc: DesignDocument } | null>;
  load: (id: string) => Promise<DesignDocument | null>;
  rename: (id: string, name: string) => Promise<void>;
  /** Changes a design that isn't open here. */
  write: (id: string, make: (doc: DesignDocument) => DesignDocument) => Promise<void>;
  /** Notes that a branch went into the design. Returns when, or null when somebody else was first. */
  merged: (id: string) => Promise<number | null>;
  /** The merge of that moment was undone. */
  unmerged: (id: string, at: number) => Promise<void>;
  /** Not there for guests: what can be deleted is up to the people in the space. */
  remove?: (id: string) => Promise<void>;
}

/** The account's copy. Not there when the app runs without a backend. */
export interface DesignCloud {
  list: (spaceId: string) => Promise<DesignSummary[]>;
  load: (id: string) => Promise<{ doc: unknown; revision: number; spaceId: string; seq?: number; ops?: string[]; farewells?: string[]; branch?: BranchInfo } | null>;
  branches?: {
    list: (designId: string) => Promise<BranchList | null>;
    create: (payload: { designId: string; id: string; name: string; doc: string; imageStorageIds: string[] }) => Promise<void>;
    base: (id: string) => Promise<{ mainId: string; mergedAt: number | null; doc: unknown } | null>;
    rename: (id: string, name: string) => Promise<void>;
    merged: (id: string) => Promise<number | null>;
    unmerged: (id: string, at: number) => Promise<void>;
    remove: (id: string) => Promise<void>;
  };
  /** Editing together. Missing where the server can't. */
  live?: (designId: string) => LiveLink;
  /** `base` is the revision this version grew from; the cloud refuses when it has moved on. */
  save: (design: {
    id: string; spaceId: string; name: string; doc: string; base: number; saveId: string; previousSaveId?: string; imageStorageIds: string[]; preview?: string; seq?: number; replaces?: string;
  }) => Promise<{ ok: true; revision: number; missing: string[] } | { ok: false; reason: 'conflict' | 'deleted' | 'too-large' | 'behind' }>;
  remove: (id: string) => Promise<void>;
  uploadImage: (blob: Blob) => Promise<string>;
  imageUrl: (storageId: string) => Promise<string | null>;
  savePictures: (id: string, pictures: { nodeId: string; data: string }[]) => Promise<void>;
  cardPicture: (cardId: string, spaceId: string) => Promise<string | null>;
  getSpaceTokens?: (spaceId: string) => Promise<{ revision: number; tokensJson: string; updatedAt: number } | null>;
  saveSpaceTokens?: (spaceId: string, tokensJson: string) => Promise<{ revision: number; updatedAt: number }>;
  getSpaceLibrary?: (spaceId: string) => Promise<{ revision: number; libraryJson: string; updatedAt: number } | null>;
  saveSpaceLibrary?: (spaceId: string, libraryJson: string) => Promise<{ revision: number; updatedAt: number }>;
  listVersions?: (designId: string) => Promise<DesignVersionSummary[]>;
  saveVersion?: (designId: string, name: string, docJson: string) => Promise<DesignVersionSummary>;
  loadVersion?: (designId: string, versionId: string) => Promise<{ id: string; name: string; docJson: string; createdAt: number } | null>;
  deleteVersion?: (designId: string, versionId: string) => Promise<void>;
  listComments?: (designId: string) => Promise<DesignCommentThread[]>;
  addComment?: (designId: string, pageId: string, x: number, y: number, text: string) => Promise<DesignCommentThread>;
  replyComment?: (designId: string, commentId: string, text: string) => Promise<DesignCommentReply>;
  resolveComment?: (designId: string, commentId: string, resolved: boolean) => Promise<void>;
  deleteComment?: (designId: string, commentId: string) => Promise<void>;
  getShareLink?: (designId: string) => Promise<DesignShareLink | null>;
  createOrUpdateShareLink?: (designId: string, mode: 'design' | 'prototype', access: ShareAccess) => Promise<DesignShareLink>;
  revokeShareLink?: (designId: string) => Promise<void>;
  listOwnedForBackup?: () => Promise<{
    designs: { id: string; spaceId: string; name: string; preview: string | null; createdAt: number; updatedAt: number; imageStorageIds: string[] }[];
    designSystems: { spaceId: string; tokensJson: string; libraryJson?: string; updatedAt: number }[];
    customFonts?: CustomFontRecord[];
  }>;
  exportDesignForBackup?: (id: string) => Promise<{
    id: string;
    spaceId: string;
    name: string;
    preview: string | null;
    createdAt: number;
    updatedAt: number;
    parts: string[];
    ops?: string[];
    versions: { name: string; docJson: string; createdByName?: string; createdAt: number }[];
    comments: { pageId: string; x: number; y: number; text: string; authorName: string; resolved: boolean; replies: { id: string; text: string; authorName: string; createdAt: number }[]; createdAt: number }[];
    pictures: { nodeId: string; data: string }[];
    shareSettings?: { enabled: boolean; mode: 'design' | 'prototype' };
    imageUrls: Record<string, string>;
  } | null>;
  restoreDesignFromBackup?: (payload: {
    id: string;
    spaceId: string;
    name: string;
    doc: string;
    imageStorageIds: string[];
    preview?: string;
    createdAt?: number;
    updatedAt?: number;
    versions?: { name: string; docJson: string; createdByName?: string; createdAt: number }[];
    comments?: { pageId: string; x: number; y: number; text: string; authorName: string; resolved: boolean; replies: { id: string; text: string; authorName: string; createdAt: number }[]; createdAt: number }[];
    pictures?: { nodeId: string; data: string }[];
    shareSettings?: { enabled: boolean; mode: 'design' | 'prototype' };
  }) => Promise<{ ok: true; revision: number; missing: string[] }>;
  listTemplates?: () => Promise<{ id: string; name: string; width: number; height: number; payloadJson: string; preview?: string; createdAt: number; updatedAt: number }[]>;
  saveTemplate?: (payload: { id: string; name: string; width: number; height: number; payloadJson: string; preview?: string }) => Promise<{ ok: true; id: string; name: string; updatedAt: number }>;
  renameTemplate?: (id: string, name: string) => Promise<{ ok: true; id: string; name: string; updatedAt: number }>;
  deleteTemplate?: (id: string) => Promise<void>;
  listSpaceFonts?: (spaceId: string) => Promise<CustomFontRecord[]>;
  uploadSpaceFont?: (payload: { spaceId: string; id: string; family: string; format: CustomFontFormat; blob: Blob }) => Promise<CustomFontRecord>;
  deleteSpaceFont?: (spaceId: string, id: string) => Promise<void>;
  searchPhotos?: StockSearch;
  /** Exports that are kept with a design. */
  exports?: (designId: string) => ExportsApi;
}
export interface SavedExport { id: string; name: string; format: string; width: number; height: number; sizeBytes: number; byName: string; createdAt: number; url: string }
export interface ExportsApi {
  list: () => Promise<SavedExport[]>;
  save: (file: Blob, about: { name: string; width: number; height: number }) => Promise<{ id: string; url: string | null }>;
  remove: (id: string) => Promise<void>;
}

export interface OpenedDesign { doc: DesignDocument; spaceId: string; revision?: number; /** There when it can be edited together with others. */ live?: LiveStart; /** Not reachable any more, but with changes of ours that never got there. */ lost?: boolean; /** When this one is a branch: of what. */ branch?: BranchInfo }

const LOCAL_DELAY = 250;
const CLOUD_DELAY = 650;
const CLOUD_MAX_WAIT = 4_000;
const RETRY_DELAY = 10_000;
const LIST_LOCAL_TIMEOUT = 4_000;
const LIST_CLOUD_TIMEOUT = 6_500;

/** Races a promise against a bounded timeout so first-open fetches never stall forever. */
export function withTimeout<T>(work: Promise<T>, ms: number, message = 'timeout'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

const toDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const usedImages = (doc: DesignDocument): Set<string> => new Set(
  Object.values(doc.nodes).flatMap((n) => [...n.fills, ...n.strokes]).flatMap((p) => (p.type === 'image' ? [p.imageId] : p.type === 'pattern' && p.imageId ? [p.imageId] : [])),
);

/** The designs of one account on this device, and their copies in the cloud. */
export class DesignFiles {
  readonly owner: string;
  readonly cloud: DesignCloud | null;
  constructor(owner: string, cloud: DesignCloud | null) {
    this.owner = owner;
    this.cloud = cloud;
  }

  /** Everything in a space, newest first. `offline` means only this device's copies could be read. */
  async list(spaceId: string): Promise<{ designs: (DesignSummary & { onlyHere: boolean })[]; offline: boolean; error?: string }> {
    const localPromise = withTimeout(localDesigns.byOwner(this.owner), LIST_LOCAL_TIMEOUT, 'local-list-timeout')
      // Branches are found in the design they belong to.
      .then((rows) => rows.filter((d) => d.spaceId === spaceId && !d.branchOf))
      .catch((err) => {
        console.warn('[beRuang Design] local IndexedDB list failed:', err instanceof Error ? err.message : String(err));
        return [] as LocalDesign[];
      });
    const remotePromise = this.cloud
      ? withTimeout(this.cloud.list(spaceId), LIST_CLOUD_TIMEOUT, 'cloud-list-timeout')
        .then((rows) => ({ rows, offline: false, error: undefined as string | undefined }))
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn('[beRuang Design] cloud list query failed:', msg);
          return { rows: [] as DesignSummary[], offline: true, error: msg };
        })
      : Promise.resolve({ rows: [] as DesignSummary[], offline: false, error: undefined as string | undefined });

    const [local, { rows: remote, offline, error }] = await Promise.all([localPromise, remotePromise]);
    const known = new Map(remote.map((r) => [r.id, r]));
    const out = new Map<string, DesignSummary & { onlyHere: boolean }>();
    for (const r of remote) out.set(r.id, { ...r, onlyHere: false });
    for (const d of local) {
      const r = known.get(d.id);
      if (!r && !offline && this.cloud && d.revision > 0 && !d.dirty) {
        // Deleted on another device.
        await localDesigns.remove(d.id).catch(() => {});
        continue;
      }
      if (r && !d.dirty) continue;
      out.set(d.id, {
        id: d.id, spaceId, name: d.name, updatedAt: d.updatedAt, revision: d.revision,
        preview: d.preview ? await withTimeout(toDataUrl(d.preview), 2_000, 'preview-timeout').catch(() => null) : r?.preview ?? null, onlyHere: !!this.cloud && !r,
      });
    }
    return { designs: [...out.values()].sort((a, b) => b.updatedAt - a.updatedAt), offline, ...(error ? { error } : {}) };
  }

  async create(spaceId: string, name: string, pageName: string): Promise<DesignDocument> {
    return await this.begin(spaceId, createDocument(name, undefined, pageName));
  }

  /** Starts a design from a document that was put together elsewhere. */
  createFrom(spaceId: string, doc: DesignDocument): Promise<DesignDocument> { return this.begin(spaceId, doc); }

  private async begin(spaceId: string, doc: DesignDocument, preview?: string): Promise<DesignDocument> {
    await this.keep(doc, spaceId, 0, true);
    // Sync immediately to Convex when online so new designs never appear stuck as "local only".
    if (this.cloud && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const res = await this.cloud.save({
          id: doc.id, spaceId, name: doc.name, doc: JSON.stringify(packDocument(doc)),
          base: 0, saveId: newId(), imageStorageIds: [], ...(preview ? { preview } : {}),
        });
        if (res.ok) await this.keep(doc, spaceId, res.revision, false);
      } catch (err) {
        if (isPlanLimitMessage(serverMessage(err))) {
          await localDesigns.remove(doc.id).catch(() => {});
          throw err;
        }
        // Offline or transient HTTPS error: local draft stays dirty and migrates/retries automatically.
      }
    }
    return doc;
  }

  private keep(doc: DesignDocument, spaceId: string, revision: number, dirty: boolean, preview: Blob | null = null, seq?: number, branchOf?: string): Promise<unknown> {
    return localDesigns.put({ id: doc.id, owner: this.owner, spaceId, name: doc.name, updatedAt: Date.now(), doc, preview, dirty, revision, ...(seq === undefined ? {} : { seq }), ...(branchOf ? { branchOf } : {}) });
  }

  /** The newest version: this device's when it has unsent changes, otherwise the cloud's. */
  async open(id: string): Promise<OpenedDesign> {
    const found = await localDesigns.get(id).catch(() => undefined);
    const local = found?.owner === this.owner ? found : undefined;
    const together = !!this.cloud?.live;
    if (this.cloud && (!local?.dirty || (together && local.revision > 0))) {
      try {
        const remote = await this.cloud.load(id);
        if (remote) {
          const base = assemble(remote.doc, remote.ops);
          const seq = remote.seq ?? 0;
          const live = { ...(together ? { live: { base, seq } } : {}), ...(remote.branch ? { branch: remote.branch } : {}) };
          if (!local?.dirty || (local.farewell && remote.farewells?.includes(local.farewell))) {
            await this.keep(base, remote.spaceId, remote.revision, false, local?.preview ?? null, seq, remote.branch?.of).catch(() => {});
            return { doc: base, spaceId: remote.spaceId, revision: remote.revision, ...live };
          }
          // Changed here while offline: that goes on top of whatever the others did meanwhile.
          const before = local.base ?? (local.revision === remote.revision && !remote.ops?.length ? base : null);
          if (before) {
            const own = diffDocs(before, parseDocument(local.doc));
            return { doc: own ? applyPatch(base, own) : base, spaceId: remote.spaceId, revision: remote.revision, ...live };
          }
        }
        if (!remote && local?.revision && !local.dirty) {
          await localDesigns.remove(id);
          throw new Error('design-gone');
        }
        // Taken out of the space, or deleted by someone else. What was not sent yet is still worth showing.
        if (!remote && local?.revision) return { doc: parseDocument(local.doc), spaceId: local.spaceId, revision: local.revision, lost: true };
      } catch (e) {
        if (!local || (e instanceof Error && (e.message === 'newer-version' || e.message === 'design-gone'))) throw e;
        // Offline. What is here is a fine place to go on from, and the rest comes when there is a connection.
        if (together && local.seq !== undefined) {
          const doc = parseDocument(local.doc);
          return { doc, spaceId: local.spaceId, revision: local.revision, live: { base: local.base ? parseDocument(local.base) : doc, seq: local.seq } };
        }
      }
    }
    if (!local) throw new Error('design-gone');
    return { doc: parseDocument(local.doc), spaceId: local.spaceId, revision: local.revision };
  }

  /** Sends what is only on this device as a change, so nobody's work in between is touched. */
  private async sendMerged({ doc, spaceId, revision = 0, live }: OpenedDesign & { live: LiveStart }): Promise<void> {
    const cloud = this.cloud!;
    let next = doc;
    for (const id of usedImages(doc)) {
      const image = next.images[id];
      if (!image || image.storageId || image.asset) continue;
      const blob = await localImages.get(id);
      if (blob) next = { ...next, images: { ...next.images, [id]: { ...image, storageId: await cloud.uploadImage(blob) } } };
    }
    const patch = diffDocs(live.base, next);
    let { seq } = live;
    if (patch) {
      const used = usedImages(next);
      const images = Object.values(next.images).flatMap((i) => (i.storageId && used.has(i.id) && !live.base.images[i.id]?.storageId ? [i.storageId] : []));
      const answer = await cloud.live!(doc.id).push({ clientId: newId(), opId: newId(), patch: JSON.stringify(patch), images });
      // Too big for one change. Opening the design sends it.
      if (!answer.ok) return;
      seq = answer.seq;
    }
    // Others may have been at it meanwhile: the next time it is opened, it is read again anyway.
    await this.keep(next, spaceId, revision, false, (await localDesigns.get(doc.id).catch(() => undefined))?.preview ?? null, seq).catch(() => {});
  }

  // ---------------------------------------------------------------- branches

  /** Pictures that only this device has go to the server, so the branch has them too. */
  private async withPictures(doc: DesignDocument): Promise<DesignDocument> {
    let next = doc;
    for (const id of usedImages(doc)) {
      const image = next.images[id];
      if (!image || image.storageId || image.asset) continue;
      const blob = await localImages.get(id);
      if (blob) next = { ...next, images: { ...next.images, [id]: { ...image, storageId: await this.cloud!.uploadImage(blob) } } };
    }
    return next;
  }
  async createBranch(doc: DesignDocument, name: string): Promise<string> {
    const id = newId();
    const full = await this.withPictures(doc);
    const used = usedImages(full);
    await this.cloud!.branches!.create({ designId: doc.id, id, name, doc: JSON.stringify(packDocument({ ...full, id })), imageStorageIds: Object.values(full.images).flatMap((i) => (i.storageId && used.has(i.id) ? [i.storageId] : [])) });
    return id;
  }
  async branchBase(id: string): Promise<{ mainId: string; mergedAt: number | null; doc: DesignDocument } | null> {
    const found = await this.cloud!.branches!.base(id);
    return found && { ...found, doc: parseDocument(found.doc) };
  }
  /** A design as the server has it right now, without opening it. */
  async peek(id: string): Promise<DesignDocument | null> {
    const found = await this.cloud!.load(id);
    return found && assemble(found.doc, found.ops);
  }
  /** Changes a design that isn't open here, on top of whatever others did to it last. */
  async write(id: string, make: (doc: DesignDocument) => DesignDocument): Promise<void> {
    const cloud = this.cloud!;
    const found = await cloud.load(id);
    if (!found) throw new Error('That design is gone.');
    const before = assemble(found.doc, found.ops);
    const next = await this.withPictures(make(before));
    const patch = diffDocs(before, next);
    if (!patch) return;
    const used = usedImages(next);
    const text = JSON.stringify(patch);
    const images = Object.values(next.images).flatMap((i) => (i.storageId && used.has(i.id) ? [i.storageId] : []));
    const answer = text.length < 690_000 ? await cloud.live!(id).push({ clientId: newId(), opId: newId(), patch: text, images: images.filter((s) => !Object.values(before.images).some((i) => i.storageId === s)) }) : null;
    if (answer?.ok) return;
    // More than fits in one change: the whole design, as long as nobody was faster.
    const saved = await cloud.save({ id, spaceId: found.spaceId, name: next.name, doc: JSON.stringify(packDocument(next)), base: found.revision, saveId: newId(), imageStorageIds: images, seq: found.seq ?? 0, replaces: newId() });
    if (!saved.ok) throw new Error(saved.reason === 'too-large' ? 'This design is too large for a branch.' : 'Someone else is changing this design right now. Try again.');
  }

  async rename(id: string, name: string): Promise<void> {
    const opened = await this.open(id);
    const { doc, spaceId, live } = opened;
    if (live && navigator.onLine) { await this.sendMerged({ ...opened, live, doc: { ...doc, name } }); return; }
    const save = new DesignSaver(this, doc, spaceId);
    save.change({ ...doc, name });
    await save.close();
  }

  async duplicate(id: string, name: string): Promise<void> {
    const { doc, spaceId } = await this.open(id);
    const preview = (await localDesigns.get(id))?.preview ?? null;
    // Images get their own copy, so deleting one design never breaks the other.
    const images: DesignDocument['images'] = {};
    const ids = new Map<string, string>();
    for (const image of Object.values(doc.images)) {
      if (image.asset) { images[image.id] = image; continue; }
      const blob = await this.image(image).catch(() => null);
      if (!blob) continue;
      const copy = newId();
      await localImages.put(copy, blob);
      ids.set(image.id, copy);
      images[copy] = { id: copy, name: image.name, width: image.width, height: image.height };
    }
    const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([key, n]) => [key, n.fills.some((p) => p.type === 'image')
      ? { ...n, fills: n.fills.map((p) => (p.type === 'image' ? { ...p, imageId: ids.get(p.imageId) ?? p.imageId } : p)) } : n]));
    const copy = { ...doc, id: newId(), name, images, nodes };
    await this.keep(copy, spaceId, 0, true, preview);
    const save = new DesignSaver(this, copy, spaceId);
    save.push();
    await save.close();
  }

  async remove(id: string): Promise<void> {
    const local = await localDesigns.get(id).catch(() => undefined);
    // The cloud goes first: if that fails, the design simply stays everywhere.
    await this.cloud?.remove(id);
    await localDesigns.remove(id).catch(() => {});
    const others = await localDesigns.byOwner(this.owner).catch(() => []);
    const kept = new Set(others.flatMap((d) => Object.keys(d.doc.images)));
    for (const imageId of Object.keys(local?.doc.images ?? {})) {
      if (!kept.has(imageId)) await localImages.remove(imageId).catch(() => {});
    }
  }

  /** New pictures for the live cards of a design. */
  async savePictures(designId: string, pictures: { nodeId: string; picture: Blob }[]): Promise<void> {
    if (!pictures.length) return;
    if (!this.cloud) {
      for (const p of pictures) await localImages.put(pictureKey({ designId, nodeId: p.nodeId }), p.picture);
      return;
    }
    await this.cloud.savePictures(designId, await Promise.all(pictures.map(async (p) => ({ nodeId: p.nodeId, data: await toDataUrl(p.picture) }))));
  }

  async addImage(file: File): Promise<DesignImage | null> {
    const small = await compressImageToWebP(file);
    const id = newId();
    await localImages.put(id, small.blob);
    return { id, width: small.width, height: small.height, name: file.name.slice(0, 120) };
  }

  async image(image: DesignImage): Promise<Blob | null> {
    if (image.asset) return builtinImage(image);
    const local = await localImages.get(image.id).catch(() => undefined);
    if (local) return local;
    if (!image.storageId || !this.cloud) return null;
    const url = await this.cloud.imageUrl(image.storageId);
    if (!url) return null;
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    await localImages.put(image.id, blob).catch(() => {});
    return blob;
  }

  /** Migrates legacy local-only designs and uploads any unsent drafts to Convex without data loss. */
  async sendUnsent(except?: string, spaceId?: string): Promise<number> {
    if (!this.cloud) return 0;
    // Adopt any legacy 'local' drafts (from before Convex sync or signed-out use) into this account.
    if (this.owner !== 'local') {
      const legacy = (await localDesigns.byOwner('local').catch(() => [])).filter(
        (d) => (!spaceId || d.spaceId === spaceId) && d.id !== except,
      );
      for (const d of legacy) {
        await localDesigns.put({ ...d, owner: this.owner, dirty: true }).catch(() => {});
      }
    }
    const waiting = (await localDesigns.byOwner(this.owner).catch(() => [])).filter(
      (d) => (d.dirty || d.revision === 0) && d.id !== except && (!spaceId || d.spaceId === spaceId),
    );
    let synced = 0;
    for (const d of waiting) {
      if (this.cloud.live && d.revision > 0 && (d.base || d.seq !== undefined)) {
        const opened = await this.open(d.id).catch(() => null);
        const done = opened?.live && await this.sendMerged({ ...opened, live: opened.live }).then(() => true, () => false);
        if (done) synced += 1;
        continue;
      }
      const save = new DesignSaver(this, d.doc, d.spaceId);
      save.push();
      await save.close();
      if (save.status.getState().status === 'saved') synced += 1;
    }
    return synced;
  }

  private spaceTokensKey(spaceId: string): string {
    return `beruang:space-tokens:${this.owner}:${spaceId}`;
  }

  private readLocalSpaceTokens(spaceId: string): SpaceTokensSnapshot | null {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(this.spaceTokensKey(spaceId)) : null;
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SpaceTokensSnapshot>;
      if (!parsed?.styles || typeof parsed.revision !== 'number') return null;
      return {
        revision: parsed.revision,
        updatedAt: parsed.updatedAt ?? 0,
        styles: { ...emptyStyles(), ...parsed.styles, numbers: parsed.styles.numbers ?? {}, shadows: parsed.styles.shadows ?? {}, booleans: parsed.styles.booleans ?? {} },
      };
    } catch {
      return null;
    }
  }

  private writeLocalSpaceTokens(spaceId: string, snap: SpaceTokensSnapshot): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(this.spaceTokensKey(spaceId), JSON.stringify(snap));
    } catch {
      // Ignore storage quota errors in private browsing.
    }
  }

  async loadSpaceTokens(spaceId: string): Promise<SpaceTokensSnapshot | null> {
    if (this.cloud?.getSpaceTokens) {
      try {
        const remote = await this.cloud.getSpaceTokens(spaceId);
        if (remote) {
          const parsed = JSON.parse(remote.tokensJson) as DesignStyles;
          const snap: SpaceTokensSnapshot = {
            revision: remote.revision,
            updatedAt: remote.updatedAt,
            styles: { ...emptyStyles(), ...parsed, numbers: parsed.numbers ?? {}, shadows: parsed.shadows ?? {}, booleans: parsed.booleans ?? {} },
          };
          this.writeLocalSpaceTokens(spaceId, snap);
          return snap;
        }
      } catch {
        // Offline fallback to cached local space tokens.
      }
    }
    return this.readLocalSpaceTokens(spaceId);
  }

  async saveSpaceTokens(spaceId: string, styles: DesignStyles): Promise<SpaceTokensSnapshot> {
    const clean: DesignStyles = {
      modes: styles.modes,
      colors: styles.colors,
      texts: styles.texts,
      numbers: styles.numbers ?? {},
      shadows: styles.shadows ?? {},
      booleans: styles.booleans ?? {},
    };
    if (this.cloud?.saveSpaceTokens) {
      const res = await this.cloud.saveSpaceTokens(spaceId, JSON.stringify(clean));
      const snap: SpaceTokensSnapshot = { revision: res.revision, styles: clean, updatedAt: res.updatedAt };
      this.writeLocalSpaceTokens(spaceId, snap);
      return snap;
    }
    const prev = this.readLocalSpaceTokens(spaceId);
    const snap: SpaceTokensSnapshot = { revision: (prev?.revision ?? 0) + 1, styles: clean, updatedAt: Date.now() };
    this.writeLocalSpaceTokens(spaceId, snap);
    return snap;
  }

  private spaceLibraryKey(spaceId: string): string {
    return `beruang:space-library:${this.owner}:${spaceId}`;
  }

  async loadSpaceLibrary(spaceId: string): Promise<SpaceComponentLibrary | null> {
    if (this.cloud?.getSpaceLibrary) {
      try {
        const remote = await this.cloud.getSpaceLibrary(spaceId);
        if (remote) {
          const parsed = JSON.parse(remote.libraryJson) as SpaceComponentLibrary;
          const lib: SpaceComponentLibrary = { ...parsed, version: remote.revision, updatedAt: remote.updatedAt };
          try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.spaceLibraryKey(spaceId), JSON.stringify(lib)); } catch { /* ignore */ }
          return lib;
        }
      } catch {
        // Offline fallback
      }
    }
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(this.spaceLibraryKey(spaceId)) : null;
      return raw ? (JSON.parse(raw) as SpaceComponentLibrary) : null;
    } catch {
      return null;
    }
  }

  async saveSpaceLibrary(spaceId: string, library: SpaceComponentLibrary): Promise<SpaceComponentLibrary> {
    if (this.cloud?.saveSpaceLibrary) {
      const res = await this.cloud.saveSpaceLibrary(spaceId, JSON.stringify(library));
      const next: SpaceComponentLibrary = { ...library, version: res.revision, updatedAt: res.updatedAt };
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.spaceLibraryKey(spaceId), JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    }
    const prev = await this.loadSpaceLibrary(spaceId);
    const next: SpaceComponentLibrary = { ...library, version: (prev?.version ?? 0) + 1, updatedAt: Date.now() };
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.spaceLibraryKey(spaceId), JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  }

  private localVersionsKey(designId: string): string {
    return `beruang:design-versions:${this.owner}:${designId}`;
  }

  private readLocalVersions(designId: string): (DesignVersionSummary & { docJson: string })[] {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(this.localVersionsKey(designId)) : null;
      return raw ? (JSON.parse(raw) as (DesignVersionSummary & { docJson: string })[]) : [];
    } catch {
      return [];
    }
  }

  async listVersions(designId: string): Promise<DesignVersionSummary[]> {
    if (this.cloud?.listVersions) {
      try { return await this.cloud.listVersions(designId); } catch { /* fallback */ }
    }
    return this.readLocalVersions(designId).map(({ docJson: _d, ...rest }) => rest);
  }

  async saveVersion(designId: string, name: string, doc: DesignDocument): Promise<DesignVersionSummary> {
    const docJson = JSON.stringify(packDocument(doc));
    if (this.cloud?.saveVersion) {
      return await this.cloud.saveVersion(designId, name, docJson);
    }
    const list = this.readLocalVersions(designId);
    const entry = { id: newId(), name: name.trim().slice(0, 80) || 'Snapshot', createdByName: 'Local', createdAt: Date.now(), docJson };
    const next = [entry, ...list].slice(0, 20);
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.localVersionsKey(designId), JSON.stringify(next)); } catch { /* ignore */ }
    const { docJson: _d, ...summary } = entry;
    return summary;
  }

  async loadVersion(designId: string, versionId: string): Promise<DesignDocument | null> {
    if (this.cloud?.loadVersion) {
      const found = await this.cloud.loadVersion(designId, versionId);
      return found ? parseDocument(JSON.parse(found.docJson)) : null;
    }
    const found = this.readLocalVersions(designId).find((v) => v.id === versionId);
    return found ? parseDocument(JSON.parse(found.docJson)) : null;
  }

  async deleteVersion(designId: string, versionId: string): Promise<void> {
    if (this.cloud?.deleteVersion) {
      await this.cloud.deleteVersion(designId, versionId);
      return;
    }
    const next = this.readLocalVersions(designId).filter((v) => v.id !== versionId);
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.localVersionsKey(designId), JSON.stringify(next)); } catch { /* ignore */ }
  }

  private localCommentsKey(designId: string): string {
    return `beruang:design-comments:${this.owner}:${designId}`;
  }

  private readLocalComments(designId: string): DesignCommentThread[] {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(this.localCommentsKey(designId)) : null;
      return raw ? (JSON.parse(raw) as DesignCommentThread[]) : [];
    } catch {
      return [];
    }
  }

  private writeLocalComments(designId: string, list: DesignCommentThread[]): void {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.localCommentsKey(designId), JSON.stringify(list)); } catch { /* ignore */ }
  }

  async listComments(designId: string): Promise<DesignCommentThread[]> {
    if (this.cloud?.listComments) {
      try {
        const remote = await this.cloud.listComments(designId);
        this.writeLocalComments(designId, remote);
        return remote;
      } catch { /* fallback */ }
    }
    return this.readLocalComments(designId);
  }

  async addComment(designId: string, pageId: string, x: number, y: number, text: string): Promise<DesignCommentThread> {
    if (this.cloud?.addComment) {
      return await this.cloud.addComment(designId, pageId, x, y, text);
    }
    const created: DesignCommentThread = {
      id: newId(), pageId, x: Math.round(x), y: Math.round(y), text: text.trim().slice(0, 1000),
      authorName: 'You', resolved: false, replies: [], createdAt: Date.now(),
    };
    this.writeLocalComments(designId, [...this.readLocalComments(designId), created]);
    return created;
  }

  async replyComment(designId: string, commentId: string, text: string): Promise<DesignCommentReply> {
    if (this.cloud?.replyComment) {
      return await this.cloud.replyComment(designId, commentId, text);
    }
    const reply: DesignCommentReply = { id: newId(), text: text.trim().slice(0, 1000), authorName: 'You', createdAt: Date.now() };
    const next = this.readLocalComments(designId).map((c) => (c.id === commentId ? { ...c, resolved: false, replies: [...c.replies, reply] } : c));
    this.writeLocalComments(designId, next);
    return reply;
  }

  async resolveComment(designId: string, commentId: string, resolved: boolean): Promise<void> {
    if (this.cloud?.resolveComment) {
      await this.cloud.resolveComment(designId, commentId, resolved);
      return;
    }
    const next = this.readLocalComments(designId).map((c) => (c.id === commentId ? { ...c, resolved } : c));
    this.writeLocalComments(designId, next);
  }

  async deleteComment(designId: string, commentId: string): Promise<void> {
    if (this.cloud?.deleteComment) {
      await this.cloud.deleteComment(designId, commentId);
      return;
    }
    this.writeLocalComments(designId, this.readLocalComments(designId).filter((c) => c.id !== commentId));
  }

  async getShareLink(designId: string): Promise<DesignShareLink | null> {
    if (!this.cloud?.getShareLink) return null;
    return await this.cloud.getShareLink(designId);
  }

  async createOrUpdateShareLink(designId: string, mode: 'design' | 'prototype', access: ShareAccess): Promise<DesignShareLink> {
    if (!this.cloud?.createOrUpdateShareLink) throw new Error('Cloud sync is required for public share links.');
    return await this.cloud.createOrUpdateShareLink(designId, mode, access);
  }

  async revokeShareLink(designId: string): Promise<void> {
    if (!this.cloud?.revokeShareLink) return;
    await this.cloud.revokeShareLink(designId);
  }

  // ---------------------------------------------------------------- custom templates (4.08)

  private localTemplatesKey(): string {
    return `beruang:design-templates:${this.owner}`;
  }

  private readLocalTemplates(): DesignTemplate[] {
    try {
      const raw = localStorage.getItem(this.localTemplatesKey());
      if (!raw) return [];
      const parsed = JSON.parse(raw) as DesignTemplate[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeLocalTemplates(list: DesignTemplate[]): void {
    try {
      localStorage.setItem(this.localTemplatesKey(), JSON.stringify(list.slice(0, 100)));
    } catch {
      // Ignore storage quota errors
    }
  }

  async listTemplates(): Promise<DesignTemplate[]> {
    if (this.cloud?.listTemplates) {
      try {
        const rows = await this.cloud.listTemplates();
        const parsed: DesignTemplate[] = [];
        for (const r of rows) {
          try {
            const payload = JSON.parse(r.payloadJson) as { nodes?: DesignTemplate['nodes']; images?: DesignTemplate['images'] };
            if (!Array.isArray(payload.nodes) || !payload.nodes.length) continue;
            parsed.push({
              id: r.id,
              name: r.name,
              width: r.width,
              height: r.height,
              nodes: payload.nodes,
              images: Array.isArray(payload.images) ? payload.images : [],
              ...(r.preview ? { preview: r.preview } : {}),
              createdAt: r.createdAt,
              updatedAt: r.updatedAt,
            });
          } catch {
            // Skip malformed row
          }
        }
        this.writeLocalTemplates(parsed);
        return parsed;
      } catch {
        // Fall through to cached local templates when offline
      }
    }
    return this.readLocalTemplates();
  }

  async saveTemplate(template: DesignTemplate): Promise<DesignTemplate> {
    if (this.cloud?.saveTemplate) {
      await this.cloud.saveTemplate({
        id: template.id,
        name: template.name,
        width: template.width,
        height: template.height,
        payloadJson: JSON.stringify({ nodes: template.nodes, images: template.images }),
        ...(template.preview ? { preview: template.preview } : {}),
      });
    }
    const existing = this.readLocalTemplates().filter((t) => t.id !== template.id);
    this.writeLocalTemplates([template, ...existing]);
    return template;
  }

  async renameTemplate(id: string, name: string): Promise<void> {
    const clean = name.trim().slice(0, 80);
    if (!clean) return;
    if (this.cloud?.renameTemplate) {
      await this.cloud.renameTemplate(id, clean);
    }
    const next = this.readLocalTemplates().map((t) => (t.id === id ? { ...t, name: clean, updatedAt: Date.now() } : t));
    this.writeLocalTemplates(next);
  }

  async deleteTemplate(id: string): Promise<void> {
    if (this.cloud?.deleteTemplate) {
      await this.cloud.deleteTemplate(id);
    }
    this.writeLocalTemplates(this.readLocalTemplates().filter((t) => t.id !== id));
  }

  /** Creates a new design pre-populated from a saved custom template. */
  async createFromTemplate(spaceId: string, template: DesignTemplate, pageName: string): Promise<DesignDocument> {
    return await this.begin(spaceId, createDocumentFromTemplate(template, template.name, pageName), template.preview);
  }

  /** Creates a new design pre-populated with a built-in Starter UI Kit component. */
  async createFromStarterKit(spaceId: string, kitId: StarterKitId, name: string, pageName: string, lang?: string): Promise<DesignDocument> {
    const base = createDocument(name, undefined, pageName);
    const edit = new Edit(base);
    insertStarterKitItem(edit, kitId, Object.keys(base.pages)[0], 0, 0, lang);
    return await this.begin(spaceId, edit.finish());
  }

  private localFontsKey(spaceId: string): string {
    return `beruang:space-fonts:${this.owner}:${spaceId}`;
  }

  private readLocalFonts(spaceId: string): CustomFontRecord[] {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(this.localFontsKey(spaceId)) : null;
      if (!raw) return [];
      const parsed = JSON.parse(raw) as CustomFontRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeLocalFonts(spaceId: string, fonts: CustomFontRecord[]): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.localFontsKey(spaceId), JSON.stringify(fonts));
      }
    } catch {
      // Ignore storage quota errors.
    }
  }

  async listSpaceFonts(spaceId: string): Promise<CustomFontRecord[]> {
    const local = this.readLocalFonts(spaceId);
    if (this.cloud?.listSpaceFonts) {
      try {
        const remote = (await this.cloud.listSpaceFonts(spaceId)).filter((f) => f.url);
        this.writeLocalFonts(spaceId, remote);
        return remote;
      } catch {
        return local;
      }
    }
    // Kept on this device only: the list never offers a font whose file is gone.
    const kept = await Promise.all(local.map(async (f) => !!f.url || !!(await localImages.get(`font:${f.id}`).catch(() => undefined))));
    return local.filter((_, i) => kept[i]);
  }

  async uploadSpaceFont(spaceId: string, file: File, maxBytes = MAX_CUSTOM_FONT_BYTES): Promise<CustomFontRecord> {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const check = validateFontUpload(file.name, bytes.byteLength, bytes.slice(0, 8), maxBytes);
    if (!check.ok) {
      if (check.reason === 'too-large') throw new Error('Font file is too large for your plan.');
      throw new Error('Only valid .woff2, .ttf, or .otf font files are supported.');
    }
    // Downloaded fonts often have a code for a file name; the file itself knows its real name.
    const own = await import('./engine/glyphs').then((m) => m.readFontName(bytes)).catch(() => null);
    const taken = (await this.listSpaceFonts(spaceId).catch(() => [])).map((f) => f.family);
    const family = pickFontName(own, check.family, taken);
    const id = newId();
    const blob = new Blob([buf], { type: FONT_MIME_BY_FORMAT[check.format] });
    await localImages.put(`font:${id}`, blob).catch(() => {});

    let saved: CustomFontRecord = {
      id,
      spaceId,
      family,
      format: check.format,
      sizeBytes: bytes.byteLength,
      createdAt: Date.now(),
    };
    if (this.cloud?.uploadSpaceFont) {
      saved = await this.cloud.uploadSpaceFont({
        spaceId,
        id,
        family,
        format: check.format,
        blob,
      });
    }
    const existing = this.readLocalFonts(spaceId).filter((f) => f.id !== saved.id);
    this.writeLocalFonts(spaceId, [...existing, saved].sort((a, b) => a.family.localeCompare(b.family)));
    return saved;
  }

  async deleteSpaceFont(spaceId: string, id: string): Promise<void> {
    if (this.cloud?.deleteSpaceFont) {
      await this.cloud.deleteSpaceFont(spaceId, id);
    }
    await localImages.remove(`font:${id}`).catch(() => {});
    this.writeLocalFonts(spaceId, this.readLocalFonts(spaceId).filter((f) => f.id !== id));
  }
}

/** Saves one open design: to this device almost at once, to the cloud when there's a pause. */
export class DesignSaver {
  readonly status = createStore<{ status: SaveStatus; conflict: string | null; problem: string | null }>(
    () => ({ status: 'saved', conflict: null, problem: null }),
  );
  /** Draws a small picture of the design for the list. */
  drawPreview: (() => Promise<Blob | null>) | null = null;
  /** Tells the open editor where an image ended up. */
  onImageStored: (imageId: string, storageId: string | undefined) => void = () => {};
  /** Name for the copy made when two devices changed the same design. */
  copyName: (name: string) => string = (name) => `${name} 2`;
  private files: DesignFiles;
  private doc: DesignDocument;
  private spaceId: string;
  private revision = -1;
  private preview: Blob | null = null;
  private localTimer = 0;
  private cloudTimer = 0;
  private waitingSince = 0;
  private changed = false;
  /** Version the cloud has. */
  private sent: DesignDocument | null = null;
  /** Last save sent without hearing back; the cloud may have it after all. */
  private lastTry: string | undefined;
  private copy: { id: string; name: string; from: string } | null = null;
  private previewStale = false;
  private sending: Promise<void> | null = null;

  constructor(files: DesignFiles, doc: DesignDocument, spaceId: string, initialRevision?: number) {
    this.files = files;
    this.doc = doc;
    this.spaceId = spaceId;
    if (typeof initialRevision === 'number' && initialRevision > 0) {
      this.revision = initialRevision;
    }
    if (!files.cloud) {
      this.status.setState({ status: 'local' });
    } else if (this.revision < 0) {
      // If this design was opened from an unsynced local draft, start migrating it to Convex right away.
      void this.base().then(() => {
        if (this.needsInitialSync && !this.changed) {
          this.needsInitialSync = false;
          this.changed = true;
          this.setStatus('saving');
          this.planCloud(150);
        }
      });
    }
  }

  private needsInitialSync = false;

  /** Immediately retries a failed or offline cloud save. */
  retry(): void {
    if (!this.files.cloud) return;
    this.changed = true;
    this.status.setState({ status: 'saving', problem: null });
    window.clearTimeout(this.cloudTimer);
    void this.send();
  }

  private setStatus(status: SaveStatus): void { this.status.setState({ status }); }

  change(doc: DesignDocument): void {
    if (doc === this.doc) return;
    // After a conflict the editor keeps going under the old id, but its work belongs to the copy.
    this.doc = this.copy ? { ...doc, id: this.copy.id, name: doc.name === this.copy.from ? this.copy.name : doc.name } : doc;
    this.previewStale = true;
    this.push();
  }

  push(): void {
    this.changed = true;
    this.setStatus('saving');
    window.clearTimeout(this.localTimer);
    this.localTimer = window.setTimeout(() => void this.writeLocal(true), LOCAL_DELAY);
    this.planCloud();
  }

  private planCloud(delay = CLOUD_DELAY): void {
    if (!this.files.cloud) return;
    this.waitingSince ||= Date.now();
    window.clearTimeout(this.cloudTimer);
    this.cloudTimer = window.setTimeout(() => void this.send(), Math.max(0, Math.min(delay, this.waitingSince + CLOUD_MAX_WAIT - Date.now())));
  }

  private async base(): Promise<void> {
    if (this.revision >= 0) return;
    const local = await localDesigns.get(this.doc.id).catch(() => undefined);
    this.revision = local?.revision ?? 0;
    this.preview = local?.preview ?? null;
    this.lastTry = local?.lastTry;
    if (local && (local.dirty || local.revision === 0)) this.needsInitialSync = true;
    if (!this.preview) this.previewStale = true;
  }

  private async writeLocal(dirty: boolean): Promise<boolean> {
    window.clearTimeout(this.localTimer);
    this.localTimer = 0;
    await this.base();
    const { doc } = this;
    const record: LocalDesign = {
      id: doc.id, owner: this.files.owner, spaceId: this.spaceId, name: doc.name, updatedAt: Date.now(), doc, preview: this.preview, dirty, revision: this.revision, lastTry: this.lastTry,
    };
    try {
      await localDesigns.put(record);
      if (!this.files.cloud) this.setStatus('local');
      return true;
    } catch {
      if (!this.files.cloud) this.setStatus('failed');
      return false;
    }
  }

  private async refreshPreview(): Promise<boolean> {
    const next = await this.drawPreview?.().catch(() => null);
    this.previewStale = false;
    if (next) this.preview = next;
    return !!next;
  }

  private send(): Promise<void> {
    window.clearTimeout(this.cloudTimer);
    this.sending ??= this.sendNow().finally(() => { this.sending = null; });
    return this.sending;
  }

  private async sendNow(withPreview = false): Promise<void> {
    const { cloud } = this.files;
    if (!cloud || !this.changed) return;
    this.waitingSince = 0;
    await this.base();
    if (!navigator.onLine) { await this.writeLocal(true); this.setStatus('offline'); return; }
    let imageError: unknown = null;
    try {
      for (const id of usedImages(this.doc)) {
        const image = this.doc.images[id];
        if (!image || image.storageId || image.asset) continue;
        const blob = await localImages.get(id);
        if (!blob) continue;
        try {
          this.markImage(id, await cloud.uploadImage(blob));
        } catch (e) {
          // A full plan or a bad connection shouldn't keep the rest of the design from being saved.
          imageError = e;
          break;
        }
      }
      const { doc } = this;
      if (imageError && doc === this.sent) throw imageError;
      this.changed = false;
      const used = usedImages(doc);
      const saveId = newId();
      const previousSaveId = this.lastTry;
      this.lastTry = saveId;
      const result = await cloud.save({
        id: doc.id, spaceId: this.spaceId, name: doc.name, doc: JSON.stringify(packDocument(doc)), base: this.revision, saveId, previousSaveId,
        imageStorageIds: Object.values(doc.images).filter((i) => i.storageId && used.has(i.id)).map((i) => i.storageId!),
        preview: withPreview && this.preview ? await toDataUrl(this.preview) : undefined,
      });
      if (result.ok) {
        this.revision = result.revision;
        this.lastTry = undefined;
        this.sent = doc;
        if (imageError) throw imageError;
        for (const image of Object.values(this.doc.images)) {
          // Uploaded, but cleaned up before a save could claim it: send it again.
          if (image.storageId && result.missing.includes(image.storageId) && await localImages.get(image.id)) {
            this.markImage(image.id, undefined);
            this.changed = true;
          }
        }
        this.status.setState({ problem: null });
        // Show "Saved" immediately as soon as the cloud write succeeds (don't wait for IndexedDB).
        if (this.changed) {
          this.planCloud();
        } else {
          this.setStatus('saved');
        }
        await this.writeLocal(this.changed);
      } else if (result.reason === 'conflict' || result.reason === 'deleted') await this.saveAsCopy();
      else { this.changed = true; await this.writeLocal(true); this.setStatus('too-large'); }
    } catch (e) {
      this.changed = true;
      await this.writeLocal(true);
      this.setStatus(navigator.onLine ? 'failed' : 'offline');
      if (navigator.onLine && e instanceof Error) this.status.setState({ problem: e.message });
      this.planCloud(RETRY_DELAY);
    }
  }

  private markImage(id: string, storageId: string | undefined): void {
    this.doc = { ...this.doc, images: { ...this.doc.images, [id]: { ...this.doc.images[id], storageId } } };
    this.onImageStored(id, storageId);
  }

  /** Both sides changed. Neither is thrown away: this device's version becomes its own file. */
  private async saveAsCopy(): Promise<void> {
    const old = this.doc.id;
    const from = this.copy?.from ?? this.doc.name;
    this.copy = { id: newId(), name: this.copyName(this.doc.name), from };
    this.doc = { ...this.doc, id: this.copy.id, name: this.copy.name };
    this.revision = 0;
    this.lastTry = undefined;
    this.changed = true;
    await this.writeLocal(true);
    await localDesigns.remove(old).catch(() => {});
    this.status.setState({ conflict: this.doc.name });
    await this.sendNow();
  }

  /** Call when the page is being hidden: timers may never fire again. */
  flush(): void {
    if (!this.changed) return;
    void this.writeLocal(true);
    if (this.files.cloud) void this.send();
  }

  /** Writes everything, with a fresh preview. The design is always on this device when this resolves. */
  async close(): Promise<void> {
    window.clearTimeout(this.localTimer);
    window.clearTimeout(this.cloudTimer);
    await this.sending;
    await this.base();
    if (this.previewStale && await this.refreshPreview()) this.changed = true;
    if (!this.changed) return;
    await this.writeLocal(true);
    if (this.files.cloud) await this.sendNow(true);
    window.clearTimeout(this.cloudTimer);
  }
}
