import type { DesignDocument } from './model/types';

/**
 * Designs and their images, kept in this browser. Every edit lands here first,
 * so going offline or closing the tab never loses work; the cloud copy follows.
 */
export interface LocalDesign {
  id: string;
  owner: string;
  spaceId: string;
  name: string;
  updatedAt: number;
  doc: DesignDocument;
  preview: Blob | null;
  /** True while this device has changes the cloud doesn't. */
  dirty: boolean;
  /** Cloud revision these changes started from; 0 when it was never uploaded. */
  revision: number;
  /** Number of the last change of others that is in here, and the server's version our own changes came on top of. */
  seq?: number;
  base?: DesignDocument;
  /** The change that was sent while the tab closed. When the server has it, there is nothing left to send. */
  farewell?: string;
  /** A branch: the design it belongs to. */
  branchOf?: string;
  /** Name of a save that was sent but never answered. */
  lastTry?: string;
}

const DESIGNS = 'designs';
const IMAGES = 'images';
const DB_TIMEOUT_MS = 4_000;
let opening: Promise<IDBDatabase> | null = null;

function withDbTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), DB_TIMEOUT_MS);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

function open(): Promise<IDBDatabase> {
  opening ??= withDbTimeout(
    new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('storage-unavailable')); return; }
      const req = indexedDB.open('beruang-design', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(DESIGNS, { keyPath: 'id' }).createIndex('owner', 'owner');
        req.result.createObjectStore(IMAGES);
      };
      req.onsuccess = () => {
        req.result.onclose = () => { opening = null; };
        req.result.onversionchange = () => { req.result.close(); opening = null; };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('storage-blocked'));
    }),
    'storage-timeout',
  ).catch((e) => { opening = null; throw e; });
  return opening;
}

async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return withDbTimeout(
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = work(tx.objectStore(store));
      // Writes only count once the whole transaction is on disk.
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('storage-failed'));
    }),
    'storage-tx-timeout',
  );
}

export const localDesigns = {
  get: (id: string) => run<LocalDesign | undefined>(DESIGNS, 'readonly', (s) => s.get(id)),
  put: (design: LocalDesign) => run(DESIGNS, 'readwrite', (s) => s.put(design)),
  remove: (id: string) => run(DESIGNS, 'readwrite', (s) => s.delete(id)),
  byOwner: (owner: string) => run<LocalDesign[]>(DESIGNS, 'readonly', (s) => s.index('owner').getAll(owner)),
};

export const localImages = {
  get: (id: string) => run<Blob | undefined>(IMAGES, 'readonly', (s) => s.get(id)),
  put: (id: string, blob: Blob) => run(IMAGES, 'readwrite', (s) => s.put(blob, id)),
  remove: (id: string) => run(IMAGES, 'readwrite', (s) => s.delete(id)),
};

/**
 * Removes the designs an account leaves on this device. Changes that never reached the cloud are the
 * one exception: they stay under that account, where no other account sees them, and are sent when it
 * signs in again.
 */
export async function clearDesignsAfterSignOut(): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([DESIGNS, IMAGES], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('storage-failed'));
    const all = tx.objectStore(DESIGNS).getAll() as IDBRequest<LocalDesign[]>;
    all.onsuccess = () => {
      const kept = new Set<string>();
      for (const design of all.result) {
        if (design.dirty && design.owner !== 'local') Object.keys(design.doc?.images ?? {}).forEach((id) => kept.add(id));
        else tx.objectStore(DESIGNS).delete(design.id);
      }
      const images = tx.objectStore(IMAGES);
      const keys = images.getAllKeys();
      keys.onsuccess = () => keys.result.forEach((key) => { if (!kept.has(String(key))) images.delete(key); });
    };
  });
}
