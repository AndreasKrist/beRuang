export type AccentColor = 'cobalt' | 'vermilion' | 'marigold' | 'mint' | 'orchid';
export type SpaceMotif = 'arch' | 'circle' | 'blocks' | 'wave';
export type CardTone = 'paper' | AccentColor;
export type ViewMode = 'canvas' | 'moodboard' | 'notes' | 'todos' | 'commonplace' | 'connections';

export interface Space {
  id: string;
  name: string;
  accent: AccentColor;
  motif: SpaceMotif;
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
  | 'link';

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
  sourceMeta?: string;
  tags: string[];
  tone: CardTone;
  linkedNoteId?: string;
  createdAt: number;
}

export type EntityKind = 'canvas_item' | 'note' | 'todo' | 'commonplace';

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

export interface WorkspaceState {
  spaces: Space[];
  notes: Note[];
  todos: TodoItem[];
  canvasItems: CanvasItem[];
  drawings: DrawingStroke[];
  commonplace: CommonplaceEntry[];
  connections: Connection[];
}

/** Shows a short message. Pass an action to add a button, labelled Undo by default. */
export type ShowToast = (message: string, action?: () => void, label?: string) => void;
