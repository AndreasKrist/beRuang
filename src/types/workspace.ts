export type AccentColor = 'cobalt' | 'vermilion' | 'marigold' | 'mint' | 'orchid';
export type SpaceMotif = 'arch' | 'circle' | 'blocks' | 'wave';
export type CardTone = 'paper' | AccentColor;
export type ViewMode = 'canvas' | 'thoughts' | 'moodboard' | 'design' | 'todos' | 'connections' | 'notes' | 'commonplace';

export interface Space {
  id: string;
  name: string;
  accent: AccentColor;
  motif: SpaceMotif;
  isShared?: boolean;
  createdAt: number;
}

export interface Note {
  id: string;
  spaceId: string;
  title: string;
  body: string;
  tags: string[];
  pinned: boolean;
  updatedAt: number;
}

export type TodoPriority = 'low' | 'medium' | 'high';

export interface TodoItem {
  id: string;
  spaceId: string;
  title: string;
  done: boolean;
  priority: TodoPriority;
  dueDate?: string;
  linkedNoteId?: string;
  createdAt: number;
}

export type CanvasItemKind =
  | 'sticky'
  | 'image'
  | 'swatch'
  | 'note_ref'
  | 'todo_list'
  | 'link'
  | 'font_pair'
  | 'ui_snippet'
  | 'before_after'
  | 'gradient'
  | 'icon'
  | 'motion'
  | 'design';

export interface CanvasItem {
  id: string;
  spaceId: string;
  kind: CanvasItemKind;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  tone: CardTone;
  title: string;
  content: string;
  imageUrl?: string;
  storageId?: string;
  originalSizeBytes?: number;
  fileName?: string;
  swatches?: string[];
  refNoteId?: string;
  linkUrl?: string;
  tags?: string[];
  sourceLabel?: string;
  collection?: string;
  metaJson?: string;
  updatedAt: number;
}

export type DrawingTool = 'pen' | 'highlighter';

export interface DrawingStroke {
  id: string;
  spaceId: string;
  tool: DrawingTool;
  color: string;
  size: number;
  /** Compact JSON array of [x, y] pairs in canvas world coordinates */
  points: [number, number][];
  createdAt: number;
}

export type CommonplaceKind = 'quote' | 'thought' | 'excerpt' | 'reference';

export interface CommonplaceEntry {
  id: string;
  spaceId: string;
  kind: CommonplaceKind;
  content: string;
  reflection?: string;
  sourceTitle: string;
  sourceAuthor?: string;
  sourceUrl?: string;
  sourceThumbnailUrl?: string;
  sourceMeta?: string;
  tags: string[];
  tone: CardTone;
  linkedNoteId?: string;
  createdAt: number;
}

export interface ThoughtAttachment {
  id: string;
  storageId?: string;
  imageUrl?: string;
  originalSizeBytes?: number;
  fileName?: string;
  width?: number;
  height?: number;
  caption?: string;
  uploading?: boolean;
}

export interface ThoughtFollowUp {
  id: string;
  text: string;
  createdAt: number;
}

export interface Thought {
  id: string;
  spaceId: string;
  title?: string;
  /** The user's own thought (supports checklist blocks and lightweight markdown). */
  body: string;
  /** Exact quoted words, always kept visually & structurally separate from body. */
  passage?: string;
  sourceTitle?: string;
  sourceAuthor?: string;
  sourceUrl?: string;
  sourceThumbnailUrl?: string;
  sourceMeta?: string;
  attachments?: ThoughtAttachment[];
  tags: string[];
  pinned: boolean;
  followUps?: ThoughtFollowUp[];
  /** True when saved (e.g. shared link) without writing a thought yet. */
  needsThought?: boolean;
  /** Last time the bear surfaced this thought on Home. */
  lastSurfacedAt?: number;
  legacyKind?: 'note' | 'commonplace';
  addedByName?: string;
  isFromSharedSpace?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type EntityKind = 'canvas_item' | 'thought' | 'note' | 'todo' | 'commonplace' | 'design';

export interface Connection {
  id: string;
  spaceId: string;
  fromId: string;
  fromType: EntityKind;
  toId: string;
  toType: EntityKind;
  label?: string;
  createdAt: number;
}

export interface BackupDesignVersion {
  name: string;
  docJson: string;
  createdByName?: string;
  createdAt: number;
}

export interface BackupDesignCommentReply {
  id: string;
  text: string;
  authorName: string;
  createdAt: number;
}

export interface BackupDesignComment {
  pageId: string;
  x: number;
  y: number;
  text: string;
  authorName: string;
  resolved: boolean;
  replies: BackupDesignCommentReply[];
  createdAt: number;
}

export interface BackupDesignShareSettings {
  enabled: boolean;
  mode: 'design' | 'prototype';
}

export interface BackupDesignPicture {
  nodeId: string;
  data: string;
}

export interface BackupDesignEntry {
  id: string;
  spaceId: string;
  name: string;
  doc: unknown;
  preview?: string | null;
  createdAt: number;
  updatedAt: number;
  versions?: BackupDesignVersion[];
  comments?: BackupDesignComment[];
  shareSettings?: BackupDesignShareSettings;
  pictures?: BackupDesignPicture[];
}

export interface BackupDesignSystem {
  spaceId: string;
  tokensJson: string;
  libraryJson?: string;
  updatedAt: number;
}

export interface BackupDesignImage {
  id: string;
  dataUrl: string;
  contentType?: string;
  name?: string;
}

export interface BackupCustomFont {
  id: string;
  spaceId: string;
  family: string;
  format: 'woff2' | 'ttf' | 'otf';
  dataUrl: string;
  sizeBytes: number;
  createdAt: number;
}

export interface WorkspaceDesignBackup {
  designs: BackupDesignEntry[];
  designSystems: BackupDesignSystem[];
  designImages: BackupDesignImage[];
  customFonts?: BackupCustomFont[];
}

export interface BackupSummary {
  spaces: number;
  thoughts: number;
  todos: number;
  canvasItems: number;
  items: number;
  designs: number;
  designSystems: number;
  designImages: number;
}

export interface WorkspaceState {
  spaces: Space[];
  thoughts?: Thought[];
  notes: Note[];
  todos: TodoItem[];
  canvasItems: CanvasItem[];
  drawings: DrawingStroke[];
  commonplace: CommonplaceEntry[];
  connections: Connection[];
}

export interface WorkspaceBackup extends WorkspaceState {
  designBackup?: WorkspaceDesignBackup;
}

/** Shows a short message. Pass an action to add a button, labelled Undo by default. */
export type ShowToast = (message: string, action?: () => void, label?: string, onDismiss?: () => void) => void;
