import { plainTitle } from './plainTitle.ts';
import type {
  BackupCustomFont,
  BackupDesignComment,
  BackupDesignEntry,
  BackupDesignImage,
  BackupDesignPicture,
  BackupDesignShareSettings,
  BackupDesignSystem,
  BackupDesignVersion,
  BackupSummary,
  CanvasItem,
  CommonplaceEntry,
  EntityKind,
  SkippedItem,
  WorkspaceBackup,
  WorkspaceDesignBackup,
  WorkspaceState,
} from '../types/workspace';
import { SAFE_FONT_DATA_URL_RE } from '../design/model/customFonts.ts';
import { cleanLists, skip } from './backupClean.ts';
import { notePreview } from './noteBlocks.ts';
import { mergeLegacyToThoughts, normalizeSearchTokens, thoughtHeadline } from './thoughtsMigration.ts';
import { stripWikiBrackets } from './wikiLinks.ts';

const shorten = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
};

export const quoteLabel = (entry: CommonplaceEntry) =>
  entry.sourceTitle || shorten(entry.content, 60) || 'Quote';

export const cardLabel = (card: CanvasItem, photoFallback = 'Photo', untitledFallback = 'Untitled card') =>
  plainTitle(card.title) || shorten(plainTitle(captionOf(card)), 60) || (card.kind === 'image' ? photoFallback : untitledFallback);

// Earlier versions wrote file details into the caption. Never show those.
const AUTO_CAPTION = /^(Compressed WebP \(\d+ KB\)|External image link \(0 KB stored\)|Saved image URL)$/;
export const captionOf = (card: CanvasItem) => (AUTO_CAPTION.test(card.content) ? '' : card.content);

export interface Found {
  id: string;
  kind: EntityKind;
  cardKind?: CanvasItem['kind'];
  spaceId: string;
  title: string;
  detail: string;
  time: number;
  done?: boolean;
}

const CARD_KIND_KEYWORDS: Record<CanvasItem['kind'], string> = {
  sticky: 'sticky note card',
  image: 'photo image picture board',
  swatch: 'color palette swatch board',
  note_ref: 'thought note',
  todo_list: 'tasks checklist todo',
  link: 'link url bookmark board',
  font_pair: 'design font pair typography type library board',
  design: 'design live card frame poster',
  ui_snippet: 'design ui snippet interface screenshot library board',
  before_after: 'design before after compare redesign library board',
  gradient: 'design gradient color css library board',
  icon: 'design icon symbol library board',
  motion: 'design motion gif animation library board',
};

function metaSearchText(metaJson?: string): string {
  if (!metaJson) return '';
  try {
    const parsed = JSON.parse(metaJson) as Record<string, unknown>;
    return Object.values(parsed)
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .filter((v): v is string => typeof v === 'string')
      .join(' ');
  } catch {
    return '';
  }
}

function everything(state: WorkspaceState): (Found & { text: string })[] {
  const hasThoughts = Array.isArray(state.thoughts) && state.thoughts.length > 0;
  const thoughtEntries: (Found & { text: string })[] = hasThoughts
    ? state.thoughts!.map((th) => {
        const body = stripWikiBrackets(notePreview(th.body || '').text);
        const source = [th.sourceTitle, th.sourceAuthor].filter(Boolean).join(', ');
        const detail = th.title?.trim()
          ? body || th.passage || source
          : source || th.passage || '';
        return {
          id: th.id,
          kind: 'thought' as const,
          spaceId: th.spaceId,
          time: th.updatedAt,
          title: thoughtHeadline(th),
          detail,
          text: `${th.title ?? ''} ${body} ${th.passage ?? ''} ${th.sourceTitle ?? ''} ${th.sourceAuthor ?? ''} ${th.sourceUrl ?? ''} ${th.tags.join(' ')} ${(th.followUps ?? []).map((f) => f.text).join(' ')}`,
        };
      })
    : [
        ...state.notes.map((n) => {
          const body = notePreview(n.body).text;
          return {
            id: n.id, kind: 'note' as const, spaceId: n.spaceId, time: n.updatedAt,
            title: n.title || shorten(body, 60) || 'Untitled note', detail: body,
            text: `${body} ${n.tags.join(' ')}`,
          };
        }),
        ...state.commonplace.map((c) => ({
          id: c.id, kind: 'commonplace' as const, spaceId: c.spaceId, time: c.createdAt,
          title: shorten(c.content, 90), detail: [c.sourceTitle, c.sourceAuthor].filter(Boolean).join(', '),
          text: `${c.content} ${c.reflection ?? ''} ${c.sourceTitle} ${c.sourceAuthor ?? ''} ${c.tags.join(' ')}`,
        })),
      ];

  return [
    ...thoughtEntries,
    ...state.todos.map((t) => ({
      id: t.id, kind: 'todo' as const, spaceId: t.spaceId, time: t.createdAt,
      title: plainTitle(t.title), detail: '', done: t.done, text: [t.note, ...(t.subtasks ?? []).map((s) => s.title)].filter(Boolean).join(' '),
    })),
    // Note and task cards only mirror items that are already listed.
    ...state.canvasItems.filter((c) => c.kind !== 'note_ref' && c.kind !== 'todo_list').map((c) => ({
      id: c.id, kind: 'canvas_item' as const, cardKind: c.kind, spaceId: c.spaceId, time: c.updatedAt,
      title: stripWikiBrackets(cardLabel(c)),
      detail: stripWikiBrackets(
        (c.title ? captionOf(c) : '') || c.collection || c.sourceLabel || ''
      ),
      text: `${captionOf(c)} ${c.collection ?? ''} ${c.linkUrl ?? ''} ${c.sourceLabel ?? ''} ${CARD_KIND_KEYWORDS[c.kind] ?? ''} ${metaSearchText(c.metaJson)} ${(c.tags ?? []).join(' ')}`,
    })),
  ];
}

/** Every word must appear somewhere (#groceries and groceries both match). Title matches come first, then newest. */
export function searchWorkspace(state: WorkspaceState, query: string, limit = 30): Found[] {
  const words = normalizeSearchTokens(query);
  const score = (title: string) => words.filter((w) => title.toLowerCase().includes(w)).length;
  return everything(state)
    .filter((item) => {
      const hay = `${item.title} ${item.text}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .sort((a, b) => score(b.title) - score(a.title) || b.time - a.time)
    .slice(0, limit)
    .map(({ text: _text, ...found }) => ({ ...found, detail: shorten(found.detail, 110) }));
}

const SAFE_BACKUP_IMAGE_RE = /^data:image\/(webp|jpeg|png|gif);base64,[A-Za-z0-9+/]+=*$/;

function sanitizeShareSettings(raw: unknown): BackupDesignShareSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  const mode = obj.mode === 'prototype' ? 'prototype' : 'design';
  // Never preserve or pass through any share token from a backup file.
  return { enabled, mode };
}

function sanitizeDesignBackup(raw: unknown, skipped: SkippedItem[]): WorkspaceDesignBackup | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const designs: BackupDesignEntry[] = [];
  if (Array.isArray(obj.designs)) {
    for (const item of obj.designs) {
      const d = (item && typeof item === 'object' && !Array.isArray(item) ? item : {}) as Record<string, unknown>;
      if (typeof d.id !== 'string' || !d.id || typeof d.spaceId !== 'string' || !d.spaceId || !d.doc || typeof d.doc !== 'object') {
        skipped.push(skip('design', item, 'broken'));
        continue;
      }
      const versions: BackupDesignVersion[] = Array.isArray(d.versions)
        ? d.versions
            .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v))
            .filter((v) => typeof v.docJson === 'string')
            .slice(0, 20)
            .map((v) => ({
              name: typeof v.name === 'string' ? v.name.slice(0, 80) : 'Snapshot',
              docJson: v.docJson as string,
              ...(typeof v.createdByName === 'string' ? { createdByName: v.createdByName.slice(0, 80) } : {}),
              createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : Date.now(),
            }))
        : [];
      const comments: BackupDesignComment[] = Array.isArray(d.comments)
        ? d.comments
            .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && !Array.isArray(c))
            .filter((c) => typeof c.text === 'string' && typeof c.pageId === 'string')
            .slice(0, 200)
            .map((c) => ({
              pageId: String(c.pageId).slice(0, 64),
              x: typeof c.x === 'number' && Number.isFinite(c.x) ? Math.round(c.x) : 0,
              y: typeof c.y === 'number' && Number.isFinite(c.y) ? Math.round(c.y) : 0,
              text: String(c.text).slice(0, 1000),
              authorName: typeof c.authorName === 'string' ? c.authorName.slice(0, 80) : 'User',
              resolved: Boolean(c.resolved),
              replies: Array.isArray(c.replies)
                ? c.replies
                    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r))
                    .filter((r) => typeof r.text === 'string')
                    .slice(0, 50)
                    .map((r, idx) => ({
                      id: typeof r.id === 'string' && r.id ? r.id.slice(0, 64) : `r-${idx}`,
                      text: String(r.text).slice(0, 1000),
                      authorName: typeof r.authorName === 'string' ? r.authorName.slice(0, 80) : 'User',
                      createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
                    }))
                : [],
              createdAt: typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) ? c.createdAt : Date.now(),
            }))
        : [];
      const pictures: BackupDesignPicture[] = Array.isArray(d.pictures)
        ? d.pictures
            .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !Array.isArray(p))
            .filter((p) => typeof p.nodeId === 'string' && typeof p.data === 'string' && SAFE_BACKUP_IMAGE_RE.test(p.data))
            .slice(0, 20)
            .map((p) => ({ nodeId: String(p.nodeId).slice(0, 64), data: String(p.data) }))
        : [];
      const preview =
        typeof d.preview === 'string' && SAFE_BACKUP_IMAGE_RE.test(d.preview) ? d.preview : null;
      const shareSettings = sanitizeShareSettings(d.shareSettings);
      designs.push({
        id: d.id.slice(0, 64),
        spaceId: d.spaceId.slice(0, 64),
        name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 120) : 'Untitled',
        doc: d.doc,
        preview,
        createdAt: typeof d.createdAt === 'number' && Number.isFinite(d.createdAt) ? d.createdAt : Date.now(),
        updatedAt: typeof d.updatedAt === 'number' && Number.isFinite(d.updatedAt) ? d.updatedAt : Date.now(),
        ...(versions.length ? { versions } : {}),
        ...(comments.length ? { comments } : {}),
        ...(shareSettings ? { shareSettings } : {}),
        ...(pictures.length ? { pictures } : {}),
      });
    }
  }

  const designSystems: BackupDesignSystem[] = [];
  if (Array.isArray(obj.designSystems)) {
    for (const item of obj.designSystems) {
      const s = (item && typeof item === 'object' && !Array.isArray(item) ? item : {}) as Record<string, unknown>;
      if (typeof s.spaceId !== 'string' || !s.spaceId || typeof s.tokensJson !== 'string') {
        skipped.push(skip('design-system', item, 'broken'));
        continue;
      }
      designSystems.push({
        spaceId: s.spaceId.slice(0, 64),
        tokensJson: s.tokensJson,
        ...(typeof s.libraryJson === 'string' && s.libraryJson ? { libraryJson: s.libraryJson } : {}),
        updatedAt: typeof s.updatedAt === 'number' && Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(),
      });
    }
  }

  const designImages: BackupDesignImage[] = [];
  if (Array.isArray(obj.designImages)) {
    for (const item of obj.designImages) {
      const img = (item && typeof item === 'object' && !Array.isArray(item) ? item : {}) as Record<string, unknown>;
      if (typeof img.id !== 'string' || !img.id || typeof img.dataUrl !== 'string' || !SAFE_BACKUP_IMAGE_RE.test(img.dataUrl)) {
        skipped.push(skip('image', item, 'broken'));
        continue;
      }
      designImages.push({
        id: img.id.slice(0, 64),
        dataUrl: img.dataUrl,
        ...(typeof img.contentType === 'string' ? { contentType: img.contentType.slice(0, 64) } : {}),
        ...(typeof img.name === 'string' ? { name: img.name.slice(0, 120) } : {}),
      });
    }
  }

  const customFonts: BackupCustomFont[] = [];
  if (Array.isArray(obj.customFonts)) {
    for (const item of obj.customFonts) {
      const f = (item && typeof item === 'object' && !Array.isArray(item) ? item : {}) as Record<string, unknown>;
      if (
        typeof f.id !== 'string' || !f.id || typeof f.spaceId !== 'string' || !f.spaceId ||
        typeof f.family !== 'string' || !f.family || typeof f.dataUrl !== 'string' ||
        (f.format !== 'woff2' && f.format !== 'ttf' && f.format !== 'otf') ||
        !SAFE_FONT_DATA_URL_RE.test(f.dataUrl)
      ) {
        skipped.push(skip('font', { title: f.family }, 'broken'));
        continue;
      }
      customFonts.push({
        id: f.id.slice(0, 64),
        spaceId: f.spaceId.slice(0, 64),
        family: f.family.slice(0, 60),
        format: f.format,
        dataUrl: f.dataUrl,
        sizeBytes: typeof f.sizeBytes === 'number' && Number.isFinite(f.sizeBytes) ? Math.max(0, f.sizeBytes) : 0,
        createdAt: typeof f.createdAt === 'number' && Number.isFinite(f.createdAt) ? f.createdAt : Date.now(),
      });
    }
  }

  return { designs, designSystems, designImages, ...(customFonts.length ? { customFonts } : {}) };
}

/** Summarizes counts in a workspace backup (including designs). */
export function summarizeBackup(backup: WorkspaceBackup): BackupSummary {
  const designs = backup.designBackup?.designs.length ?? 0;
  const designSystems = backup.designBackup?.designSystems.length ?? 0;
  const designImages = backup.designBackup?.designImages.length ?? 0;
  const thoughts = backup.thoughts?.length ?? backup.notes.length + backup.commonplace.length;
  const todos = backup.todos.length;
  const canvasItems = backup.canvasItems.length;
  return {
    spaces: backup.spaces.length,
    thoughts,
    todos,
    canvasItems,
    items: thoughts + todos + canvasItems,
    designs,
    designSystems,
    designImages,
    ...(backup.skipped?.length ? { skipped: backup.skipped } : {}),
  };
}

const NOT_A_BACKUP = 'That isn’t a beRuang backup. Choose the .json file you saved with Back up.';

/** Reads a backup file (including older backups without `thoughts` or `designBackup`), or explains why it can't be used. */
export function parseBackup(text: string): WorkspaceBackup {
  let data: Partial<WorkspaceBackup> | null = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }
  if (!data || !Array.isArray(data.spaces) || !data.spaces.length) {
    throw new Error(NOT_A_BACKUP);
  }
  const { state, skipped } = cleanLists(data);
  if (!state.spaces.length) throw new Error(NOT_A_BACKUP);
  const merged = mergeLegacyToThoughts(state.notes, state.commonplace, state.thoughts, state.connections);
  const designBackup = sanitizeDesignBackup(data.designBackup, skipped);
  return {
    ...state,
    thoughts: merged.thoughts,
    connections: [...state.connections, ...merged.newConnections],
    ...(designBackup ? { designBackup } : {}),
    ...(skipped.length ? { skipped } : {}),
  };
}
