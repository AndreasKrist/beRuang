import type {
  BackupCustomFont,
  BackupDesignComment,
  BackupDesignEntry,
  BackupDesignImage,
  BackupDesignSystem,
  BackupDesignVersion,
  RestoreKind,
  SkippedItem,
  WorkspaceDesignBackup,
} from '../types/workspace';
import { FONT_MIME_BY_FORMAT, SAFE_FONT_DATA_URL_RE, type CustomFontFormat } from './model/customFonts';
import { skip } from '../utils/backupClean';
import { saveOne } from '../utils/restoreRunner';
import { assemble } from './live';
import { connectCloud } from './cloud';
import { DesignFiles, type DesignCloud } from './files';
import { pictureKey } from './link';
import { localDesigns, localImages } from './localDb';
import { packDocument, parseDocument } from './model/document';
import type { SpaceComponentLibrary } from './model/library';
import type { DesignDocument, DesignStyles } from './model/types';

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(webp|jpeg|png|gif);base64,([A-Za-z0-9+/]+=*)$/;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = SAFE_IMAGE_DATA_URL_RE.exec(dataUrl);
  if (!m) return null;
  const mime = `image/${m[1]}`;
  const b64 = m[2];
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function fontDataUrlToBlob(dataUrl: string, format: CustomFontFormat): Blob | null {
  const m = SAFE_FONT_DATA_URL_RE.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = atob(m[1]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: FONT_MIME_BY_FORMAT[format] });
  } catch {
    return null;
  }
}

function stripStorageIds(doc: DesignDocument): DesignDocument {
  const images: DesignDocument['images'] = {};
  for (const [id, img] of Object.entries(doc.images)) {
    images[id] = { id: img.id, name: img.name, width: img.width, height: img.height, ...(img.asset ? { asset: img.asset } : {}) };
  }
  return { ...doc, images };
}

function usedImageIds(doc: DesignDocument): Set<string> {
  return new Set(
    Object.values(doc.nodes)
      .flatMap((n) => [...n.fills, ...n.strokes])
      .flatMap((p) => (p.type === 'image' ? [p.imageId] : p.type === 'pattern' && p.imageId ? [p.imageId] : [])),
  );
}

function readLocalVersionsRaw(owner: string, designId: string): BackupDesignVersion[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(`beruang:design-versions:${owner}:${designId}`) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { name?: string; docJson?: string; createdByName?: string; createdAt?: number }[];
    return Array.isArray(parsed)
      ? parsed
          .filter((v) => typeof v.docJson === 'string')
          .map((v) => ({
            name: v.name || 'Snapshot',
            docJson: v.docJson!,
            ...(v.createdByName ? { createdByName: v.createdByName } : {}),
            createdAt: v.createdAt ?? Date.now(),
          }))
      : [];
  } catch {
    return [];
  }
}

function readLocalCommentsRaw(owner: string, designId: string): BackupDesignComment[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(`beruang:design-comments:${owner}:${designId}`) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw) as BackupDesignComment[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalVersionsRaw(owner: string, designId: string, versions: BackupDesignVersion[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const rows = versions.slice(-20).map((v, idx) => ({
      id: `v-${idx}-${v.createdAt}`,
      name: v.name,
      createdByName: v.createdByName ?? 'Local',
      createdAt: v.createdAt,
      docJson: v.docJson,
    }));
    localStorage.setItem(`beruang:design-versions:${owner}:${designId}`, JSON.stringify(rows));
  } catch {
    // Ignore storage quota errors.
  }
}

function writeLocalCommentsRaw(owner: string, designId: string, comments: BackupDesignComment[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const rows = comments.slice(0, 200).map((c, idx) => ({
      id: `c-${idx}-${c.createdAt}`,
      pageId: c.pageId,
      x: c.x,
      y: c.y,
      text: c.text,
      authorName: c.authorName,
      resolved: c.resolved,
      replies: c.replies,
      createdAt: c.createdAt,
    }));
    localStorage.setItem(`beruang:design-comments:${owner}:${designId}`, JSON.stringify(rows));
  } catch {
    // Ignore storage quota errors.
  }
}

/** Collects all owned designs, versions, comments, share settings (no tokens), design systems, and images for backup. */
export async function collectDesignBackup(options: {
  ownerId: string;
  spaceIds: string[];
  sessionToken?: string | null;
  cloudOverride?: DesignCloud | null;
}): Promise<WorkspaceDesignBackup> {
  const { ownerId, spaceIds, sessionToken, cloudOverride } = options;
  const cloud = cloudOverride !== undefined ? cloudOverride : sessionToken ? connectCloud(sessionToken) : null;
  const allowedSpaces = new Set(spaceIds);
  const designsMap = new Map<string, BackupDesignEntry>();
  const systemsMap = new Map<string, BackupDesignSystem>();
  const imagesMap = new Map<string, BackupDesignImage>();
  const fontsMap = new Map<string, BackupCustomFont>();

  const captureFont = async (font: { id: string; spaceId: string; family: string; format: CustomFontFormat; sizeBytes: number; url?: string; createdAt: number }) => {
    if (fontsMap.has(font.id)) return;
    if (allowedSpaces.size && !allowedSpaces.has(font.spaceId)) return;
    let blob: Blob | null = (await localImages.get(`font:${font.id}`).catch(() => undefined)) ?? null;
    if (!blob && font.url) {
      try {
        const res = await fetch(font.url);
        if (res.ok) blob = await res.blob();
      } catch {
        // Offline or expired font URL: skip cleanly.
      }
    }
    if (!blob) return;
    try {
      const typed = blob.type ? blob : new Blob([await blob.arrayBuffer()], { type: FONT_MIME_BY_FORMAT[font.format] });
      const dataUrl = await blobToDataUrl(typed);
      if (SAFE_FONT_DATA_URL_RE.test(dataUrl)) {
        fontsMap.set(font.id, {
          id: font.id,
          spaceId: font.spaceId,
          family: font.family,
          format: font.format,
          dataUrl,
          sizeBytes: font.sizeBytes || typed.size,
          createdAt: font.createdAt,
        });
      }
    } catch {
      // Ignore unreadable font blob.
    }
  };

  const captureImage = async (id: string, name: string, storageUrl?: string) => {
    if (imagesMap.has(id)) return;
    let blob: Blob | null = (await localImages.get(id).catch(() => undefined)) ?? null;
    if (!blob && storageUrl) {
      try {
        const res = await fetch(storageUrl);
        if (res.ok) blob = await res.blob();
      } catch {
        // Offline or expired image URL: skip cleanly without failing whole backup.
      }
    }
    if (!blob) return;
    try {
      const dataUrl = await blobToDataUrl(blob);
      if (SAFE_IMAGE_DATA_URL_RE.test(dataUrl)) {
        imagesMap.set(id, { id, dataUrl, contentType: blob.type || undefined, name });
      }
    } catch {
      // Ignore unreadable blob.
    }
  };

  // 1. Collect from Convex cloud if signed in
  if (cloud?.listOwnedForBackup && cloud?.exportDesignForBackup) {
    try {
      const index = await cloud.listOwnedForBackup();
      for (const ds of index.designSystems) {
        if (allowedSpaces.size && !allowedSpaces.has(ds.spaceId)) continue;
        systemsMap.set(ds.spaceId, {
          spaceId: ds.spaceId,
          tokensJson: ds.tokensJson,
          ...(ds.libraryJson ? { libraryJson: ds.libraryJson } : {}),
          updatedAt: ds.updatedAt,
        });
      }
      for (const f of index.customFonts ?? []) {
        await captureFont(f);
      }
      for (const item of index.designs) {
        if (allowedSpaces.size && !allowedSpaces.has(item.spaceId)) continue;
        const bundle = await cloud.exportDesignForBackup(item.id).catch(() => null);
        if (!bundle) continue;
        let doc: DesignDocument;
        try {
          doc = assemble(JSON.parse(bundle.parts.join('')), bundle.ops);
        } catch {
          continue;
        }
        for (const img of Object.values(doc.images)) {
          const url = img.storageId ? bundle.imageUrls[img.storageId] : undefined;
          await captureImage(img.id, img.name, url);
        }
        designsMap.set(bundle.id, {
          id: bundle.id,
          spaceId: bundle.spaceId,
          name: bundle.name,
          doc: packDocument(stripStorageIds(doc)),
          preview: bundle.preview,
          createdAt: bundle.createdAt,
          updatedAt: bundle.updatedAt,
          ...(bundle.versions.length ? { versions: bundle.versions } : {}),
          ...(bundle.comments.length ? { comments: bundle.comments } : {}),
          ...(bundle.shareSettings ? { shareSettings: { enabled: bundle.shareSettings.enabled, mode: bundle.shareSettings.mode } } : {}),
          ...(bundle.pictures.length ? { pictures: bundle.pictures } : {}),
        });
      }
    } catch {
      // Fall through to local copies so offline backup still works.
    }
  }

  // 2. Include local-only / dirty designs and local design systems (works for both local mode and offline unsent drafts)
  const localRows = await localDesigns.byOwner(ownerId).catch(() => []);
  for (const row of localRows) {
    if (allowedSpaces.size && !allowedSpaces.has(row.spaceId)) continue;
    if (designsMap.has(row.id) && !row.dirty) continue;
    const doc = parseDocument(row.doc);
    for (const img of Object.values(doc.images)) {
      await captureImage(img.id, img.name);
    }
    const existing = designsMap.get(row.id);
    const preview = row.preview ? await blobToDataUrl(row.preview).catch(() => existing?.preview ?? null) : existing?.preview ?? null;
    const versions = existing?.versions?.length ? existing.versions : readLocalVersionsRaw(ownerId, row.id);
    const comments = existing?.comments?.length ? existing.comments : readLocalCommentsRaw(ownerId, row.id);
    designsMap.set(row.id, {
      id: row.id,
      spaceId: row.spaceId,
      name: row.name,
      doc: packDocument(stripStorageIds(doc)),
      preview,
      createdAt: existing?.createdAt ?? row.updatedAt,
      updatedAt: row.updatedAt,
      ...(versions.length ? { versions } : {}),
      ...(comments.length ? { comments } : {}),
      ...(existing?.shareSettings ? { shareSettings: existing.shareSettings } : {}),
      ...(existing?.pictures?.length ? { pictures: existing.pictures } : {}),
    });
  }

  // Local space tokens & component libraries for spaces not already captured from cloud
  const files = new DesignFiles(ownerId, null);
  for (const spaceId of spaceIds) {
    const localFonts = await files.listSpaceFonts(spaceId).catch(() => []);
    for (const f of localFonts) await captureFont(f);
    if (systemsMap.has(spaceId)) continue;
    const [tokensSnap, libSnap] = await Promise.all([
      files.loadSpaceTokens(spaceId).catch(() => null),
      files.loadSpaceLibrary(spaceId).catch(() => null),
    ]);
    if (tokensSnap || libSnap) {
      systemsMap.set(spaceId, {
        spaceId,
        tokensJson: JSON.stringify(
          tokensSnap?.styles ?? { modes: { base: { id: 'base', name: 'Light', order: 'V' } }, colors: {}, texts: {}, numbers: {}, shadows: {} },
        ),
        ...(libSnap ? { libraryJson: JSON.stringify(libSnap) } : {}),
        updatedAt: Math.max(tokensSnap?.updatedAt ?? 0, libSnap?.updatedAt ?? 0) || Date.now(),
      });
    }
  }

  return {
    designs: [...designsMap.values()],
    designSystems: [...systemsMap.values()],
    designImages: [...imagesMap.values()],
    ...(fontsMap.size ? { customFonts: [...fontsMap.values()] } : {}),
  };
}

/** Restores designs, design systems, versions, comments, share settings (fresh tokens), and design images from a backup. */
export async function restoreDesignBackup(options: {
  ownerId: string;
  designBackup?: WorkspaceDesignBackup;
  sessionToken?: string | null;
  cloudOverride?: DesignCloud | null;
}): Promise<{ designs: number; designSystems: number; designImages: number; skipped: SkippedItem[] }> {
  const { ownerId, designBackup, sessionToken, cloudOverride } = options;
  const skipped: SkippedItem[] = [];
  if (!designBackup) return { designs: 0, designSystems: 0, designImages: 0, skipped };
  /** Saves one thing. What can't be saved is listed, and the rest goes on. */
  const attempt = async (kind: RestoreKind, label: string, work: () => Promise<unknown>): Promise<boolean> => {
    const reason = await saveOne(work);
    if (reason) skipped.push(skip(kind, { title: label }, reason));
    return !reason;
  };

  const cloud = cloudOverride !== undefined ? cloudOverride : sessionToken ? connectCloud(sessionToken) : null;
  const files = new DesignFiles(ownerId, cloud);

  // 1. Restore images into IndexedDB first
  const restoredBlobs = new Map<string, Blob>();
  for (const img of designBackup.designImages) {
    const blob = dataUrlToBlob(img.dataUrl);
    if (!blob) continue;
    restoredBlobs.set(img.id, blob);
    await localImages.put(img.id, blob).catch(() => {});
  }

  // 2. Restore per-space Design Systems (tokens + component libraries)
  let restoredSystems = 0;
  for (const ds of designBackup.designSystems) {
    let savedAny = false;
    try {
      const parsedTokens = JSON.parse(ds.tokensJson) as DesignStyles;
      const parsedLib = ds.libraryJson ? (JSON.parse(ds.libraryJson) as SpaceComponentLibrary) : null;
      savedAny = await attempt('design-system', 'Design System', () => files.saveSpaceTokens(ds.spaceId, parsedTokens));
      if (parsedLib && (await attempt('design-system', 'Design System', () => files.saveSpaceLibrary(ds.spaceId, parsedLib)))) savedAny = true;
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err;
      skipped.push(skip('design-system', { title: 'Design System' }, 'broken'));
    }
    if (savedAny) restoredSystems += 1;
  }

  // 2b. Restore uploaded custom fonts (optional in older backups)
  const fontsHere = new Map<string, Set<string>>();
  for (const font of designBackup.customFonts ?? []) {
    const blob = fontDataUrlToBlob(font.dataUrl, font.format);
    if (!blob) {
      skipped.push(skip('font', { title: font.family }, 'broken'));
      continue;
    }
    await localImages.put(`font:${font.id}`, blob).catch(() => {});
    if (cloud?.uploadSpaceFont) {
      // Restoring twice shouldn't upload the same file twice.
      if (!fontsHere.has(font.spaceId)) {
        const rows = (await cloud.listSpaceFonts?.(font.spaceId).catch(() => [])) ?? [];
        fontsHere.set(font.spaceId, new Set(rows.map((f) => f.id)));
      }
      if (fontsHere.get(font.spaceId)!.has(font.id)) continue;
      await attempt('font', font.family, () =>
        cloud.uploadSpaceFont!({ spaceId: font.spaceId, id: font.id, family: font.family, format: font.format, blob }));
    } else {
      try {
        const key = `beruang:space-fonts:${ownerId}:${font.spaceId}`;
        const prev = JSON.parse(localStorage.getItem(key) || '[]') as { id: string }[];
        const next = [
          ...(Array.isArray(prev) ? prev.filter((x) => x.id !== font.id) : []),
          { id: font.id, spaceId: font.spaceId, family: font.family, format: font.format, sizeBytes: font.sizeBytes, createdAt: font.createdAt },
        ];
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
    }
  }

  // 3. Upload needed design images to Convex (once per unique image id) if online
  const uploadedStorageIds = new Map<string, string>();
  if (cloud) {
    const needed = new Set<string>();
    for (const entry of designBackup.designs) {
      try {
        const doc = parseDocument(entry.doc);
        // Images this account's copy of the design already has are used again.
        const here = await cloud.load(entry.id).catch(() => null);
        for (const img of here ? Object.values(parseDocument(here.doc).images) : []) {
          if (img.storageId && doc.images[img.id]) uploadedStorageIds.set(img.id, img.storageId);
        }
        for (const id of usedImageIds(doc)) {
          if (restoredBlobs.has(id) && !uploadedStorageIds.has(id)) needed.add(id);
        }
      } catch {
        // Handled per-design below.
      }
    }
    for (const imageId of needed) {
      const blob = restoredBlobs.get(imageId);
      if (!blob) continue;
      // Without room for the image the design is still restored, and the image stays on this device.
      await attempt('image', designBackup.designImages.find((i) => i.id === imageId)?.name ?? '', async () => {
        uploadedStorageIds.set(imageId, await cloud.uploadImage(blob));
      });
    }
  }

  // 4. Restore designs (documents, versions, comments, pictures, share settings)
  let restoredDesigns = 0;
  for (const entry of designBackup.designs) {
    let doc: DesignDocument;
    try {
      doc = parseDocument(entry.doc);
    } catch {
      skipped.push(skip('design', entry, 'broken'));
      continue;
    }
    // Rebind image storageIds to newly uploaded blobs (never trust foreign storageIds from backup)
    const nextImages: DesignDocument['images'] = {};
    for (const [imgId, img] of Object.entries(doc.images)) {
      const storageId = uploadedStorageIds.get(imgId);
      nextImages[imgId] = { id: img.id, name: img.name, width: img.width, height: img.height, ...(img.asset ? { asset: img.asset } : storageId ? { storageId } : {}) };
    }
    doc = { ...doc, id: entry.id, name: entry.name || doc.name, images: nextImages };

    const previewBlob = entry.preview ? dataUrlToBlob(entry.preview) : null;
    let revision = 0;
    let dirty = !cloud;

    if (cloud?.restoreDesignFromBackup) {
      const used = usedImageIds(doc);
      const imageStorageIds = Object.values(doc.images)
        .filter((i) => i.storageId && used.has(i.id))
        .map((i) => i.storageId!);
      const saved = await attempt('design', entry.name, async () => {
        const res = await cloud.restoreDesignFromBackup!({
          id: entry.id,
          spaceId: entry.spaceId,
          name: doc.name,
          doc: JSON.stringify(packDocument(doc)),
          imageStorageIds,
          preview: entry.preview ?? undefined,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
          versions: entry.versions,
          comments: entry.comments,
          pictures: entry.pictures,
          shareSettings: entry.shareSettings,
        });
        revision = res.revision;
      });
      if (!saved) continue;
      dirty = false;
    } else {
      if (entry.versions?.length) writeLocalVersionsRaw(ownerId, entry.id, entry.versions);
      if (entry.comments?.length) writeLocalCommentsRaw(ownerId, entry.id, entry.comments);
      if (entry.pictures?.length) {
        for (const pic of entry.pictures) {
          const b = dataUrlToBlob(pic.data);
          if (b) await localImages.put(pictureKey({ designId: entry.id, nodeId: pic.nodeId }), b).catch(() => {});
        }
      }
    }

    await localDesigns
      .put({
        id: entry.id,
        owner: ownerId,
        spaceId: entry.spaceId,
        name: doc.name,
        updatedAt: entry.updatedAt || Date.now(),
        doc,
        preview: previewBlob,
        dirty,
        revision,
      })
      .catch(() => {});
    restoredDesigns += 1;
  }

  return {
    designs: restoredDesigns,
    designSystems: restoredSystems,
    designImages: restoredBlobs.size,
    skipped,
  };
}
