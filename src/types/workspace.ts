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
  /** `HH:MM`, only together with a day. */
  dueTime?: string;
  /** `src/utils/repeat.ts` says how it is written. */
  repeat?: string;
  note?: string;
  subtasks?: Subtask[];
  /** How many notes from Claude the server has for it. Never sent back. */
  claudeNotes?: number;
  /** Where the request came from, and that Claude made it. Only the server writes these. */
  source?: { label: string; url?: string };
  byClaude?: ByClaude;
  linkedNoteId?: string;
  createdAt: number;
}

/** Through which connection, and when. */
export interface ByClaude { name: string; at: number }

export interface Subtask { id: string; title: string; done: boolean }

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
  /** Where it stands on the Board once someone moved it. */
  boardOrder?: number;
  byClaude?: ByClaude;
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
  /** That Claude made it, and what a kept prompt is for. Only the server writes these. */
  byClaude?: ByClaude;
  promptFor?: 'claude' | 'claude-code' | 'other';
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

export type RestoreKind =
  | 'space' | 'thought' | 'note' | 'task' | 'card' | 'drawing' | 'quote' | 'link'
  | 'design' | 'design-system' | 'image' | 'font';

export type SkipReason =
  /** The item itself can't be read. */
  | 'broken'
  | 'no-space'
  | 'no-thought'
  /** Belongs to a space a friend shares. */
  | 'shared'
  | 'limit'
  /** The server said no for another reason. */
  | 'refused';

export interface SkippedItem {
  kind: RestoreKind;
  label: string;
  reason: SkipReason;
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
  /** What was left out of a restore. */
  skipped?: SkippedItem[];
  /** The connection was lost before everything was restored. */
  stopped?: boolean;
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
  /** Filled in when a backup file is read: items that couldn't be read. */
  skipped?: SkippedItem[];
}

/** Shows a short message. Pass an action to add a button, labelled Undo by default. */
export type ShowToast = (message: string, action?: () => void, label?: string, onDismiss?: () => void) => void;
