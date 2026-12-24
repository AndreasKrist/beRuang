import { createStore } from 'zustand/vanilla';
import type { Editor } from './editorStore';
import type { DesignCloud, DesignFiles } from './files';
import { localDesigns, localImages } from './localDb';
import { newId, packDocument, parseDocument } from './model/document';
import { applyPatch, diffDocs, readPatch, type DocPatch } from './model/patch';
import type { DesignDocument } from './model/types';
import type { SaveStatus } from './ui/DesignEditor';

/*
 * Keeps an open design the same for everyone who has it open. Small changes go to the server, which puts them in
 * one order; what others did is put under our own changes that aren't there yet. Now and then the whole design is
 * saved as well. See design/realtime-editing.md.
 */

export interface LiveOp { seq: number; clientId: string; opId: string; patch: string | null }
export interface LiveNews { seq: number; ops: LiveOp[] }
export interface PeerRow { clientId: string; name: string; pageId: string; cursor: number[]; selection: string[]; editing: string | null; seenAt: number }
export type Peer = Omit<PeerRow, 'seenAt'> & { color: string };

/** How the live part of a design is reached. */
export interface LiveLink {
  push: (op: { clientId: string; opId: string; patch: string; images: string[] }) => Promise<{ ok: true; seq: number; missing: string[] } | { ok: false; reason: 'too-large' }>;
  changes: (after: number, onData: (news: LiveNews | null) => void, onError: (e: Error) => void) => () => void;
  people: (onData: (rows: PeerRow[]) => void) => () => void;
  here: (me: { clientId: string; pageId: string; cursor: number[]; selection: string[]; editing?: string }) => Promise<void>;
  /** Sent while the page goes away: nobody hears the answer. Small changes only. */
  pushLast: (op: { clientId: string; opId: string; patch: string }) => void;
  leave: (clientId: string) => void;
}
/** Where a design starts from: the server's version and its number. */
export interface LiveStart { base: DesignDocument; seq: number }

/** The design as it is: the saved copy with the changes that came after it. */
export function assemble(saved: unknown, ops: string[] | undefined): DesignDocument {
  return (ops ?? []).reduce((doc, text) => { const p = readPatch(text); return p ? applyPatch(doc, p) : doc; }, parseDocument(saved));
}

const ALONE_MS = 1_200;
const TOGETHER_MS = 200;
/**
 * The full copy costs the server twice its size, and the changes are safe without it. So it waits until nothing happened
 * for a minute, until five minutes have passed, or until there are so many changes that opening the design gets slow.
 */
const IDLE_SAVE_MS = 60_000;
const MOST_SAVE_MS = 5 * 60_000;
const MOST_UNSAVED = 150;
const MOST_UNSAVED_CHARS = 400_000;
const RETRY_MS = 4_000;
/** Every message here makes the server look up again who is here, for everybody who has the design open. */
const HERE_MS = 500;
const STILL_HERE_MS = 15_000;
/** Alone, one in this many: nobody is waiting for it, and whoever comes in is told right away. */
const ALONE_BEATS = 10;
/** Changes are read again with every new one until we ask from a later number. Asking costs about this much. */
const READ_AGAIN_CHARS = 8_000;
const GONE_MS = 45_000;
/** Just under what the server takes. */
const MOST_CHARS = 690_000;

const COLORS = ['#2653F5', '#C7330F', '#0B7A4B', '#C2257A', '#7A3FE0', '#00718C', '#9A4B07', '#4A4F63'];
export const peerColor = (clientId: string): string => COLORS[[...clientId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];

const usedImages = (doc: DesignDocument): Set<string> => new Set(
  Object.values(doc.nodes).flatMap((n) => [...n.fills, ...n.strokes]).flatMap((p) => ((p.type === 'image' || p.type === 'pattern') && p.imageId ? [p.imageId] : [])),
);
const refused = (e: unknown): boolean => e instanceof Error && /UNAUTHORIZED|doesn’t allow|design is gone|belongs to another account/.test(e.message);

/** Said when the space, the link or the design itself is out of reach from one moment to the next. */
export const LOST = 'You can’t change this design any more. Your last changes are kept on this device.';

export class LiveSaver {
  readonly status = createStore<{ status: SaveStatus; conflict: string | null; problem: string | null }>(() => ({ status: 'saved', conflict: null, problem: null }));
  drawPreview: (() => Promise<Blob | null>) | null = null;
  onImageStored: (imageId: string, storageId: string | undefined) => void = () => {};
  /** Two people never make a copy here, so nobody asks for its name. */
  copyName: (name: string) => string = (name) => name;
  /** Someone else is typing in the text that was just opened. */
  onTextTaken: (name: string) => void = () => {};
  readonly clientId = newId();
  /** This is a branch of another design. */
  branchOf: string | undefined;

  private files: DesignFiles;
  private cloud: DesignCloud;
  private link: LiveLink;
  private spaceId: string;
  /** What the editor shows. */
  private doc: DesignDocument;
  /** The server's version, and its number. */
  private base: DesignDocument;
  private seq: number;
  /** Sent, and not in `base` yet. `at` is its number once the server has it. */
  private sent: { opId: string; patch: DocPatch; at?: number } | null = null;
  private busy = false;
  private revision: number;
  private savedSeq: number;
  private claimed = new Set<string>();
  private editor: Editor | null = null;
  private stops: (() => void)[] = [];
  private stopChanges: () => void = () => {};
  private from = -1;
  private timers: Record<string, number> = {};
  private firstUnsaved = 0;
  /** How much was changed since the full copy, and since we last asked for changes. */
  private unsaved = 0;
  private repeated = 0;
  /** Who changed something last saves the full copy soon. The others only if that didn't happen. */
  private lastWasOurs = false;
  private previewStale = false;
  private closed = false;
  private shut = false;
  private peers = new Map<string, { row: PeerRow; heard: number }>();
  private farewell: string | undefined;
  private told = '';
  private toldAt = 0;
  private telling = false;

  constructor(files: DesignFiles, doc: DesignDocument, spaceId: string, revision: number, start: LiveStart) {
    this.files = files;
    this.cloud = files.cloud!;
    this.link = this.cloud.live!(doc.id);
    this.doc = doc;
    this.spaceId = spaceId;
    this.revision = revision;
    this.base = start.base;
    this.seq = start.seq;
    this.savedSeq = start.seq;
    for (const i of Object.values(start.base.images)) if (i.storageId) this.claimed.add(i.storageId);
    this.listen();
    if (doc !== start.base) this.plan('push', 100);
  }

  // ---------------------------------------------------------------- timers and state

  private plan(name: 'push' | 'save' | 'local' | 'here', ms: number): void {
    if (this.timers[name] || this.shut) return;
    const run = { push: () => this.push(), save: () => this.saveWhole(), local: () => this.keepLocal(), here: () => this.tell() }[name];
    this.timers[name] = window.setTimeout(() => { this.timers[name] = 0; void run(); }, ms);
  }
  private soon(name: 'push' | 'save' | 'local' | 'here', ms: number): void {
    window.clearTimeout(this.timers[name]);
    this.timers[name] = 0;
    this.plan(name, ms);
  }
  private setStatus(status: SaveStatus): void { if (this.status.getState().status !== status) this.status.setState({ status }); }
  get together(): boolean { return this.peers.size > 0; }
  private get shadow(): DesignDocument { return this.sent ? applyPatch(this.base, this.sent.patch) : this.base; }
  private get waiting(): boolean { return !!this.sent && this.sent.at === undefined; }

  // ---------------------------------------------------------------- our changes

  change(doc: DesignDocument): void {
    if (doc === this.doc) return;
    this.doc = doc;
    this.previewStale = true;
    this.lastWasOurs = true;
    // Not allowed any more: it stays on this device.
    if (this.closed) { this.plan('local', 250); return; }
    this.setStatus('saving');
    this.plan('local', 250);
    this.plan('push', this.together ? TOGETHER_MS : ALONE_MS);
  }

  retry(): void {
    this.status.setState({ status: 'saving', problem: null });
    this.closed = false;
    this.soon('push', 0);
  }

  private async push(): Promise<void> {
    if (this.busy || this.closed) return;
    if (this.sent?.at !== undefined) return; // Goes on as soon as the changes before ours are here.
    if (!this.sent) {
      const patch = diffDocs(this.base, this.doc);
      if (!patch) { this.settled(); return; }
      this.sent = { opId: newId(), patch };
    }
    if (!navigator.onLine) { this.setStatus('offline'); this.plan('push', RETRY_MS); return; }
    this.busy = true;
    const { sent } = this;
    try {
      const text = JSON.stringify(sent.patch);
      const used = usedImages(this.doc);
      const images = Object.values(this.doc.images).flatMap((i) => (i.storageId && used.has(i.id) && !this.claimed.has(i.storageId) ? [i.storageId] : []));
      const answer = text.length > MOST_CHARS ? null : await this.link.push({ clientId: this.clientId, opId: sent.opId, patch: text, images });
      if (!answer?.ok) { await this.replaceWhole(); return; }
      images.forEach((i) => { if (!answer.missing.includes(i)) this.claimed.add(i); });
      for (const image of Object.values(this.doc.images)) {
        // Uploaded, but cleaned up before the design could claim it: send it again.
        if (image.storageId && answer.missing.includes(image.storageId) && await localImages.get(image.id)) this.markImage(image.id, undefined);
      }
      this.firstUnsaved ||= Date.now();
      this.unsaved += text.length;
      sent.at = answer.seq;
      if (answer.seq === this.seq + 1) this.land();
      else window.setTimeout(() => { if (this.sent === sent) void this.catchUp(); }, 3_000);
      this.status.setState({ problem: null });
      void this.uploadImages();
      if (!this.sent && diffDocs(this.base, this.doc)) this.plan('push', this.together ? TOGETHER_MS : ALONE_MS);
      else this.settled();
    } catch (e) {
      this.failed(e);
    } finally {
      this.busy = false;
    }
  }

  /** Our change is now the last one the server has. */
  private land(): void {
    if (!this.sent) return;
    this.base = this.shadow;
    this.seq = this.sent.at!;
    this.sent = null;
  }

  private settled(): void {
    if (this.waiting || this.closed) return;
    this.setStatus('saved');
    this.plan('local', 250);
    if (this.seq > this.savedSeq) {
      const left = this.firstUnsaved ? this.firstUnsaved + MOST_SAVE_MS - Date.now() : IDLE_SAVE_MS;
      const many = this.seq - this.savedSeq >= MOST_UNSAVED || this.unsaved > MOST_UNSAVED_CHARS;
      this.soon('save', this.lastWasOurs ? Math.max(500, many ? 0 : Math.min(IDLE_SAVE_MS, left)) : MOST_SAVE_MS * (1.2 + Math.random() * 0.6));
    }
  }

  private failed(e: unknown): void {
    this.plan('local', 0);
    if (refused(e)) { this.lost(); return; }
    this.setStatus(navigator.onLine ? 'failed' : 'offline');
    if (navigator.onLine && e instanceof Error) this.status.setState({ problem: e.message });
    this.plan('push', RETRY_MS);
  }

  /** Something so big, like a pasted file full of layers, that the whole design is sent instead. */
  private async replaceWhole(): Promise<void> {
    const { doc } = this;
    const result = await this.cloud.save({ ...this.asSaved(doc), seq: this.seq, replaces: this.clientId });
    if (result.ok) {
      this.revision = result.revision;
      this.base = doc;
      this.seq += 1;
      this.savedSeq = this.seq;
      this.sent = null;
      this.settled();
      if (this.doc !== doc) this.plan('push', TOGETHER_MS);
    } else if (result.reason === 'too-large') { this.sent = null; this.setStatus('too-large'); } else if (result.reason === 'deleted') throw new Error('That design is gone.');
    else { this.sent = null; await this.catchUp(); this.plan('push', 300); }
  }

  private asSaved(doc: DesignDocument) {
    const used = usedImages(doc);
    return {
      id: doc.id, spaceId: this.spaceId, name: doc.name, doc: JSON.stringify(packDocument(doc)), base: this.revision, saveId: newId(),
      imageStorageIds: Object.values(doc.images).filter((i) => i.storageId && used.has(i.id)).map((i) => i.storageId!),
    };
  }

  /** The full copy. Whoever changed something last does it, so ten people don't save the same thing ten times. */
  private async saveWhole(preview?: string): Promise<void> {
    if (this.closed || (this.seq <= this.savedSeq && !preview) || !navigator.onLine) return;
    const { base, seq } = this;
    try {
      const result = await this.cloud.save({ ...this.asSaved(base), seq, ...(preview ? { preview } : {}) });
      if (result.ok) { this.revision = result.revision; this.savedSeq = Math.max(this.savedSeq, seq); this.firstUnsaved = 0; this.unsaved = 0; this.plan('local', 250); } else if (result.reason === 'too-large') this.setStatus('too-large');
    } catch { this.plan('save', RETRY_MS * 3); }
  }

  // ---------------------------------------------------------------- pictures

  private uploading = false;
  private async uploadImages(): Promise<void> {
    if (this.uploading) return;
    this.uploading = true;
    try {
      for (const id of usedImages(this.doc)) {
        const image = this.doc.images[id];
        if (!image || image.storageId || image.asset) continue;
        const blob = await localImages.get(id);
        if (blob) this.markImage(id, await this.cloud.uploadImage(blob));
      }
    } catch (e) {
      // A full plan or a bad connection shouldn't keep the rest of the design from being saved.
      if (e instanceof Error) this.status.setState({ problem: e.message });
    } finally { this.uploading = false; }
  }
  private markImage(id: string, storageId: string | undefined): void {
    this.onImageStored(id, storageId);
    const doc = this.editor?.state.doc ?? { ...this.doc, images: { ...this.doc.images, [id]: { ...this.doc.images[id], storageId } } };
    this.doc = doc;
    this.plan('push', TOGETHER_MS);
  }

  // ---------------------------------------------------------------- what others do

  private listen(): void {
    if (this.shut || this.from === this.seq) return;
    this.stopChanges();
    this.from = this.seq;
    this.repeated = 0;
    this.stopChanges = this.link.changes(this.seq, (news) => this.receive(news), (e) => { if (refused(e)) this.lost(); });
  }

  private lost(): void {
    if (this.closed) return;
    this.closed = true;
    this.plan('local', 0);
    // The others stop seeing us at once, and not when we have been silent for long enough.
    this.link.leave(this.clientId);
    this.peers.clear();
    this.show();
    this.status.setState({ status: 'failed', problem: LOST });
  }

  private receive(news: LiveNews | null): void {
    if (this.closed || this.shut) return;
    if (!news) { this.lost(); return; }
    let next = this.base;
    let at = this.seq;
    let ours = false;
    for (const op of news.ops) {
      if (op.seq <= at) continue;
      if (op.seq !== at + 1 || op.patch === null) { void this.catchUp(); return; }
      const mine = this.sent?.opId === op.opId;
      const patch = mine ? this.sent!.patch : readPatch(op.patch);
      if (patch) next = applyPatch(next, patch);
      this.repeated += op.patch.length;
      if (!mine) this.unsaved += op.patch.length;
      if (mine) ours = true;
      at = op.seq;
    }
    if (at === this.seq) { if (news.seq > at && !news.ops.length) void this.catchUp(); return; }
    this.rebase(next, at, ours);
    // Not after every change: a new question each time costs more than a few small changes twice.
    if (this.seq - this.from > 15 || this.repeated > READ_AGAIN_CHARS) this.listen();
  }

  /** Puts our own unsent changes on top of the server's version, and shows the result. */
  private rebase(base: DesignDocument, seq: number, ours: boolean): void {
    const now = this.editor?.state.doc ?? this.doc;
    const own = diffDocs(this.shadow, now);
    this.base = base;
    this.seq = seq;
    if (ours) this.sent = null;
    const next = own ? applyPatch(this.shadow, own) : this.shadow;
    const theirs = diffDocs(now, next);
    if (theirs) {
      if (this.editor) this.editor.applyRemote(theirs);
      this.doc = this.editor?.state.doc ?? applyPatch(now, theirs);
      this.previewStale = true;
      if (!own) this.lastWasOurs = false;
      this.plan('local', 250);
    }
    if (!this.sent) { if (own) this.plan('push', TOGETHER_MS); else this.settled(); }
  }

  private catching: Promise<void> | null = null;
  /** Reads the whole design again: after a long time away, or when it was replaced as a whole. */
  private catchUp(): Promise<void> {
    this.catching ??= (async () => {
      try {
        const found = await this.cloud.load(this.doc.id);
        if (!found) { this.lost(); return; }
        const seq = found.seq ?? 0;
        if (seq < this.seq) return;
        this.revision = found.revision;
        this.rebase(assemble(found.doc, found.ops), seq, this.sent?.at !== undefined && this.sent.at <= seq);
        this.listen();
      } catch (e) { if (refused(e)) this.lost(); else this.plan('push', RETRY_MS); }
    })().finally(() => { this.catching = null; });
    return this.catching;
  }

  // ---------------------------------------------------------------- who is here

  attach(editor: Editor): void {
    this.editor = editor;
    // Read now, so writing to this device can start at once when the page is closed.
    void this.oldPreview();
    this.stops.push(this.link.people((rows) => this.see(rows)));
    this.stops.push(editor.store.subscribe((s, old) => {
      // Others watch a drag while it happens. Alone, only the result is sent.
      if (s.busy && s.doc !== old.doc && this.together) this.change(s.doc);
      // Done with a text means no longer being the first in it.
      if (!s.editingText) this.textSince = '';
      if (s.editingText && s.editingText !== old.editingText) this.askForText(s.editingText);
      // Alone, nobody needs to know. Whoever comes in is told by `see`.
      if (this.together && (s.selection !== old.selection || s.pageId !== old.pageId || s.editingText !== old.editingText)) this.plan('here', 60);
    }));
    const moving = window.setInterval(() => { if (this.together && document.visibilityState === 'visible') void this.tell(); }, HERE_MS);
    let beats = 0;
    const beat = window.setInterval(() => {
      const { together } = this;
      this.forget();
      if (together || ++beats % ALONE_BEATS === 0) void this.tell(true);
    }, STILL_HERE_MS);
    this.stops.push(() => { window.clearInterval(moving); window.clearInterval(beat); });
    void this.tell(true);
  }

  private async tell(anyway = false): Promise<void> {
    const { editor } = this;
    if (!editor || this.closed || this.shut || !navigator.onLine) return;
    const { pageId, selection, editingText } = editor.state;
    const at = editor.pointer;
    const me = { clientId: this.clientId, pageId, cursor: at ? [Math.round(at.x), Math.round(at.y)] : [], selection: selection.slice(0, 20), ...(editingText ? { editing: editingText } : {}) };
    const text = JSON.stringify(me);
    if (text === this.told && !anyway) return;
    // One at a time: two on their way could arrive the other way round, and the older one would stay. The server also
    // ignores what comes too fast after the last one. Either way the newest has to arrive, so it goes a moment later.
    if (this.telling || Date.now() - this.toldAt < 80) { this.plan('here', 90); return; }
    this.told = text;
    this.telling = true;
    await this.link.here(me).catch(() => { this.told = ''; });
    this.telling = false;
    this.toldAt = Date.now();
  }

  private see(rows: PeerRow[]): void {
    const ids = new Set(rows.map((r) => r.clientId));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.peers.delete(id);
    const was = this.together;
    for (const row of rows) {
      if (row.clientId === this.clientId) continue;
      const old = this.peers.get(row.clientId);
      this.peers.set(row.clientId, { row, heard: old && old.row.seenAt === row.seenAt ? old.heard : Date.now() });
    }
    // Somebody came in: what they don't have yet goes out now, and they get to see where we are.
    if (!was && this.together) { this.soon('push', 0); void this.tell(true); }
    this.show();
    const mine = this.editor?.state.editingText;
    if (mine) this.askForText(mine);
  }

  private forget(): void {
    let any = false;
    for (const [id, p] of this.peers) if (Date.now() - p.heard > GONE_MS) { this.peers.delete(id); any = true; }
    if (any) this.show();
  }
  private show(): void {
    this.editor?.set({ peers: [...this.peers.values()].map(({ row: { seenAt: _seen, ...p } }) => ({ ...p, color: peerColor(p.clientId) })).sort((a, b) => (a.clientId < b.clientId ? -1 : 1)) });
  }

  private textSince = '';
  /** One person types in a text at a time. Whoever was first keeps it; at the very same moment, the lower id does. */
  private askForText(id: string): void {
    const other = [...this.peers.values()].find((p) => p.row.editing === id);
    const settledIn = this.textSince === id;
    if (!other) { this.textSince = id; return; }
    if (settledIn && this.clientId < other.row.clientId) return;
    this.textSince = '';
    this.editor?.set({ editingText: null, textRange: null });
    this.onTextTaken(other.row.name);
  }

  // ---------------------------------------------------------------- this device, and leaving

  private async keepLocal(): Promise<void> {
    const { doc, base, seq } = this;
    const dirty = this.waiting || !!diffDocs(this.shadow, doc);
    await localDesigns.put({
      id: doc.id, owner: this.files.owner, spaceId: this.spaceId, name: doc.name, updatedAt: Date.now(), doc, preview: this.preview === undefined ? await this.oldPreview() : this.preview, dirty, revision: this.revision, seq, ...(this.branchOf ? { branchOf: this.branchOf } : {}), ...(dirty ? { base, ...(this.farewell ? { farewell: this.farewell } : {}) } : {}),
    }).catch(() => {});
  }
  private preview: Blob | null | undefined;
  private async oldPreview(): Promise<Blob | null> {
    if (this.preview === undefined) this.preview = (await localDesigns.get(this.doc.id).catch(() => undefined))?.preview ?? null;
    return this.preview;
  }

  /** The tab is closing. Should it come back from the browser's memory, the next sign of life puts us in the list again. */
  goodbye(): void {
    if (this.shut) return;
    // Everything of ours the server may not have, also what is on its way: setting a value twice does no harm.
    const left = this.closed ? null : diffDocs(this.base, this.editor?.state.doc ?? this.doc);
    const text = left && JSON.stringify(left);
    const opId = newId();
    if (text && text.length < 55_000) { this.farewell = opId; this.link.pushLast({ clientId: this.clientId, opId, patch: text }); }
    void this.keepLocal();
    this.told = '';
    this.link.leave(this.clientId);
  }

  /** The page is being hidden: timers may never fire again. */
  flush(): void {
    if (this.shut) return;
    void this.keepLocal();
    this.soon('push', 0);
  }

  async close(): Promise<void> {
    window.clearTimeout(this.timers.push);
    this.timers.push = 0;
    for (let i = 0; i < 40 && this.busy; i++) await new Promise((r) => setTimeout(r, 100));
    await this.keepLocal();
    for (let i = 0; i < 3 && !this.closed && (this.waiting || diffDocs(this.shadow, this.doc)); i++) { await this.push(); await this.uploadImages(); }
    if (this.previewStale) this.preview = await this.drawPreview?.().catch(() => null) ?? this.preview;
    if (!this.sent && (this.previewStale || this.seq > this.savedSeq)) await this.saveWhole(this.preview ? await asDataUrl(this.preview) : undefined);
    await this.keepLocal();
    this.end();
  }

  /** Stops listening. Safe to call twice. */
  end(): void {
    if (this.shut) return;
    this.shut = true;
    Object.values(this.timers).forEach((t) => window.clearTimeout(t));
    this.stopChanges();
    this.stops.forEach((stop) => stop());
    this.link.leave(this.clientId);
  }
}

const asDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
