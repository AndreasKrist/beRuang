import { TitleField } from './TitleField';
import { Popover } from './Popover';
import { friendlyError } from '../utils/friendlyError';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  CopyPlus,
  Ellipsis,
  ExternalLink,
  FolderInput,
  GripVertical,
  Heading2,
  ImagePlus,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  Pin,
  Plus,
  Quote,
  Redo2,
  Send,
  Tag,
  Trash2,
  Undo2,
  Waypoints,
  X,
} from 'lucide-react';
import type { ShowToast, Space, Thought, ThoughtAttachment } from '../types/workspace';
import { pluralKey, useLanguage, useT } from '../i18n/translations';
import { AutoField } from './AutoField';
import { ByClaude, PromptBar } from './ClaudeParts';
import { BearPrompt } from './BearMascot';
import { LinkPreviewCard } from './LinkPreviewCard';
import { SpaceMotifIcon } from './SpaceMotifIcon';
import { useWorkspace } from '../store/WorkspaceContext';
import { editBlock, moveCheck, newBlock, noteBody, parseNote, toggleCheck } from '../utils/noteBlocks';
import type { NoteBlock } from '../utils/noteBlocks';
import { useWide } from '../utils/media';
import { safeHttpUrl, safeImageUrl } from '../utils/safeUrl';
import { isThoughtNamed, thoughtHeadline, thoughtMatchesQuery } from '../utils/thoughtsMigration';
import {
  detectWikiTrigger,
  extractInlineTags,
  extractWikiLinkTitles,
  replaceWikiTrigger,
  stripWikiBrackets,
  type BacklinkItem,
  type WikiTrigger,
} from '../utils/wikiLinks';

const GENERIC_SOURCE_TITLES = new Set([
  'x post',
  'youtube video',
  'youtube short',
  'tiktok',
  'instagram reel',
  'instagram post',
]);

function isGenericSourceTitle(title?: string, url?: string): boolean {
  const clean = (title || '').trim().toLowerCase();
  if (!clean) return true;
  if (GENERIC_SOURCE_TITLES.has(clean)) return true;
  if (url) {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      if (clean === host) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

type Snapshot = Pick<Thought, 'title' | 'body' | 'passage' | 'attachments'>;
type Panel = 'options' | 'tags' | 'links' | 'move';
type Focus = { index: number; caret?: number; grip?: boolean };

interface ThoughtEditorProps {
  thought: Thought;
  allThoughts: Thought[];
  backlinks: BacklinkItem[];
  onChange: (thought: Thought) => void;
  onAddFollowUp: (text: string) => void;
  onLinkThought: (targetId: string, reason?: string) => void;
  onCreateAndLinkThought: (title: string) => Thought;
  onOpenThought: (id: string, spaceId?: string) => void;
  onUploadImage: (file: File) => Promise<{
    imageUrl: string;
    storageId?: string;
    width: number;
    height: number;
    originalSizeBytes?: number;
    fileName?: string;
  }>;
  onBack: () => void;
  onCanvas: () => void;
  onDelete: () => void;
  /** Missing while there is nothing saved yet. */
  onDuplicate?: () => void;
  /** Other spaces it can go to. */
  spaces: Space[];
  onMove: (spaceId: string) => void;
  onToast: ShowToast;
  onFilterByTag: (tag: string) => void;
  pinnedOnCanvas: boolean;
  linkCount: number;
  showBearPrompt?: boolean;
  leading?: React.ReactNode;
  /** The button that asks Claude about it. */
  claude?: React.ReactNode;
  children: React.ReactNode;
}

export function ThoughtEditor({
  thought,
  allThoughts,
  backlinks,
  onChange,
  onAddFollowUp,
  onLinkThought,
  onCreateAndLinkThought,
  onOpenThought,
  onUploadImage,
  onBack,
  onCanvas,
  onDelete,
  onDuplicate,
  spaces,
  onMove,
  onToast,
  onFilterByTag,
  pinnedOnCanvas,
  linkCount,
  showBearPrompt = false,
  leading,
  claude,
  children,
}: ThoughtEditorProps) {
  const tr = useT();
  const [lang] = useLanguage();
  const { fetchLinkPreview, isSaving } = useWorkspace();
  const rows = useMemo(() => parseNote(thought.body || ''), [thought.body]);
  const open = rows.flatMap((row, i) => (row.done ? [] : [i]));
  const checked = rows.flatMap((row, i) => (row.done ? [i] : []));
  const items = open.filter((i) => rows[i].kind === 'check');
  const total = items.length + checked.length;

  const [expanded, setExpanded] = useState(true);
  const wide = useWide();
  const [panel, setPanel] = useState<Panel | null>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const tagsRef = useRef<HTMLButtonElement>(null);
  const linksRef = useRef<HTMLButtonElement>(null);
  const toggle = (which: Panel) => setPanel(panel === which ? null : which);
  const [showFormat, setShowFormat] = useState(false);
  const [showPassage, setShowPassage] = useState(Boolean(thought.passage));
  const [showSource, setShowSource] = useState(
    Boolean((thought.sourceTitle || thought.sourceAuthor) && !safeHttpUrl(thought.sourceUrl))
  );
  const [tag, setTag] = useState('');
  const [followUpDraft, setFollowUpDraft] = useState('');
  const [lateOpen, setLateOpen] = useState(false);
  const lateField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (lateOpen) lateField.current?.focus(); }, [lateOpen]);
  // A tag that stands in the text is already there to see.
  const looseTags = useMemo(() => { const inline = extractInlineTags(`${thought.title ?? ''}\n${thought.body}`); return thought.tags.filter((t) => !inline.includes(t)); }, [thought.title, thought.body, thought.tags]);
  const [wikiState, setWikiState] = useState<{ rowIndex: number; trigger: WikiTrigger } | null>(null);
  const [touched, setTouched] = useState(false);
  const saveState = isSaving(thought.id) ? 'saving' : touched ? 'saved' : 'idle';

  const page = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const history = useRef({ past: [] as Snapshot[], future: [] as Snapshot[], field: '', time: 0 });
  const [drag, setDrag] = useState<{ from: number; to: number; start: number } | null>(null);
  const latestThoughtRef = useRef(thought);
  latestThoughtRef.current = thought;

  useEffect(() => {
    setShowPassage(Boolean(thought.passage));
    setShowSource(Boolean((thought.sourceTitle || thought.sourceAuthor) && !safeHttpUrl(thought.sourceUrl)));
    history.current = { past: [], future: [], field: '', time: 0 };
  }, [thought.id]);

  /** The words "Saving…" and "Saved" follow what the server really has. */
  const markSaved = () => setTouched(true);

  const focus = ({ index, caret, grip }: Focus) => {
    const row = page.current?.querySelector<HTMLElement>('[data-row="' + index + '"]');
    const field = row?.querySelector<HTMLTextAreaElement>('textarea');
    if (!field) return;
    if (grip) row?.querySelector<HTMLButtonElement>('.item-grip')?.focus();
    else {
      field.focus({ preventScroll: true });
      const pos = caret ?? field.value.length;
      field.setSelectionRange(pos, pos);
    }
    row?.scrollIntoView({ block: 'nearest' });
  };

  useLayoutEffect(() => {
    if (pendingFocus.current) focus(pendingFocus.current);
    pendingFocus.current = null;
  }, [thought.body, expanded]);

  const snapshot = (): Snapshot => ({
    title: thought.title,
    body: thought.body,
    passage: thought.passage,
    attachments: thought.attachments,
  });

  const change = (patch: Partial<Thought>, field = '', target?: Focus) => {
    if (patch.body && patch.body.length > 50000) {
      onToast(tr('thoughts.full'));
      return;
    }
    const h = history.current;
    const now = Date.now();
    if (!field || field !== h.field || now - h.time > 750) {
      h.past.push(snapshot());
      if (h.past.length > 60) h.past.shift();
    }
    h.time = now;
    h.field = field;
    h.future = [];
    pendingFocus.current = target ?? null;
    const nextBody = patch.body ?? thought.body;
    const needsThought = nextBody.trim().length > 0 ? false : thought.needsThought;
    markSaved();
    onChange({ ...thought, ...patch, needsThought });
  };

  const restore = (redo = false) => {
    const h = history.current;
    const next = (redo ? h.future : h.past).pop();
    if (!next) return;
    (redo ? h.past : h.future).push(snapshot());
    h.field = '';
    setDrag(null);
    markSaved();
    onChange({ ...thought, ...next });
  };

  const attachImages = async (files: Iterable<File>) => {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name));
    if (!imgs.length) return;

    for (const file of imgs) {
      const attId = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const previewUrl = URL.createObjectURL(file);
      const pending: ThoughtAttachment = {
        id: attId,
        imageUrl: previewUrl,
        fileName: file.name,
        uploading: true,
      };
      // Show image immediately with a saving badge and record in undo history!
      const prevAtts = latestThoughtRef.current.attachments ?? [];
      history.current.past.push({
        title: latestThoughtRef.current.title,
        body: latestThoughtRef.current.body,
        passage: latestThoughtRef.current.passage,
        attachments: prevAtts,
      });
      history.current.future = [];
      onChange({ ...latestThoughtRef.current, attachments: [...prevAtts, pending] });

      try {
        const uploaded = await onUploadImage(file);
        URL.revokeObjectURL(previewUrl);
        const cur = latestThoughtRef.current;
        const nextAtts = (cur.attachments ?? []).map((a) =>
          a.id === attId
            ? {
                id: attId,
                storageId: uploaded.storageId,
                imageUrl: uploaded.imageUrl || undefined,
                width: uploaded.width,
                height: uploaded.height,
                originalSizeBytes: uploaded.originalSizeBytes,
                fileName: uploaded.fileName,
                uploading: false,
              }
            : a
        );
        markSaved();
        onChange({ ...cur, attachments: nextAtts });
        onToast(tr('thoughts.pastedImageToast'));
      } catch (err) {
        URL.revokeObjectURL(previewUrl);
        const cur = latestThoughtRef.current;
        onChange({
          ...cur,
          attachments: (cur.attachments ?? []).filter((a) => a.id !== attId),
        });
        onToast(friendlyError(err, tr('toast.imageFailed')));
      }
    }
  };

  const removeAttachment = (attId: string) => {
    const next = (thought.attachments ?? []).filter((a) => a.id !== attId);
    change({ attachments: next.length ? next : undefined });
  };

  // Paste screenshot directly into this thought while writing it (normal text paste stays untouched).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      void attachImages(files);
    };
    window.addEventListener('paste', onPaste, true);
    return () => window.removeEventListener('paste', onPaste, true);
  }, []);

  const commit = (next: NoteBlock[], target?: Focus) => change({ body: noteBody(next) }, '', target);

  const insert = (kind: NoteBlock['kind']) => {
    const index = rows.length;
    if (kind === 'text' && rows[rows.length - 1].kind === 'text') {
      focus({ index: rows.length - 1 });
      return;
    }
    if (!thought.body) commit([newBlock(kind)], { index: 0 });
    else commit([...rows, newBlock(kind)], { index });
  };

  const insertSnippet = (prefix: string, suffix = '') => {
    const active = page.current?.querySelector<HTMLTextAreaElement>('textarea:focus');
    const rowIdx = active ? Number(active.closest<HTMLElement>('[data-row]')?.dataset.row ?? rows.length - 1) : rows.length - 1;
    const idx = Number.isFinite(rowIdx) && rows[rowIdx] ? rowIdx : 0;
    const row = rows[idx];
    if (active) {
      const start = active.selectionStart ?? row.text.length;
      const end = active.selectionEnd ?? row.text.length;
      const sel = row.text.slice(start, end);
      const nextText = row.text.slice(0, start) + prefix + sel + suffix + row.text.slice(end);
      const next = rows.map((r, i) => (i === idx ? { ...r, text: nextText } : r));
      commit(next, { index: idx, caret: start + prefix.length + sel.length });
    } else {
      const nextText = row.text ? `${row.text}\n${prefix}${suffix}` : `${prefix}${suffix}`;
      const next = rows.map((r, i) => (i === idx ? { ...r, text: nextText } : r));
      commit(next, { index: idx });
    }
  };

  const remove = (index: number, withFocus = false) => {
    const next = rows.filter((_, i) => i !== index);
    const visible = next.flatMap((row, i) => (row.done ? [] : [i]));
    const previous = visible.filter((i) => i < index).pop() ?? visible[0] ?? 0;
    commit(next, withFocus ? { index: previous } : undefined);
  };

  const wikiCandidates = useMemo(() => {
    if (!wikiState) return [];
    const q = wikiState.trigger.query.trim();
    return allThoughts
      .filter((t) => t.id !== thought.id && (!q || thoughtMatchesQuery(t, q)))
      .slice(0, 6);
  }, [wikiState, allThoughts, thought.id]);

  const applyWikiChoice = (target: Thought) => {
    if (!wikiState) return;
    const { rowIndex, trigger } = wikiState;
    const row = rows[rowIndex];
    if (!row) {
      setWikiState(null);
      return;
    }
    const label = thoughtHeadline(target);
    const { nextText, nextCaret } = replaceWikiTrigger(row.text, trigger, label);
    const nextRows = rows.map((r, i) => (i === rowIndex ? { ...r, text: nextText } : r));
    setWikiState(null);
    onLinkThought(target.id, 'linked');
    commit(nextRows, { index: rowIndex, caret: nextCaret });
  };

  const triggerWikiFromButton = () => {
    const active = page.current?.querySelector<HTMLTextAreaElement>('textarea:focus');
    const rowIdx = active ? Number(active.closest<HTMLElement>('[data-row]')?.dataset.row ?? rows.length - 1) : rows.length - 1;
    const idx = Number.isFinite(rowIdx) && rows[rowIdx] ? rowIdx : 0;
    const row = rows[idx];
    const caret = active ? active.selectionStart ?? row.text.length : row.text.length;
    const nextText = row.text.slice(0, caret) + '[[' + row.text.slice(caret);
    const nextCaret = caret + 2;
    const nextRows = rows.map((r, i) => (i === idx ? { ...r, text: nextText } : r));
    commit(nextRows, { index: idx, caret: nextCaret });
    setWikiState({ rowIndex: idx, trigger: { start: caret, end: nextCaret, query: '' } });
  };

  const syncInlineTagsAndWikiLinks = (fullText: string) => {
    const cur = latestThoughtRef.current;
    const inlineTags = extractInlineTags(fullText);
    const missingTags = inlineTags.filter((tg) => !cur.tags.includes(tg));
    if (missingTags.length > 0 && cur.tags.length < 20) {
      const nextTags = Array.from(new Set([...cur.tags, ...missingTags])).slice(0, 20);
      onChange({ ...cur, tags: nextTags });
    }
    const mentioned = extractWikiLinkTitles(fullText);
    for (const targetTitle of mentioned) {
      const needle = targetTitle.toLowerCase();
      const match = allThoughts.find(
        (t) =>
          t.id !== cur.id &&
          isThoughtNamed(t, needle)
      );
      if (match) {
        onLinkThought(match.id, 'linked');
      } else {
        const created = onCreateAndLinkThought(targetTitle);
        onLinkThought(created.id, 'linked');
      }
    }
  };

  const edit = (index: number, field: HTMLTextAreaElement) => {
    const value = field.value;
    const row = rows[index];
    const trig = detectWikiTrigger(value, field.selectionStart ?? value.length);
    setWikiState(trig ? { rowIndex: index, trigger: trig } : null);
    const next = editBlock(rows, index, value);
    if (row.kind !== 'text' && next.length > rows.length) {
      const before = value.slice(0, field.selectionStart).split('\n');
      commit(next, { index: index + before.length - 1, caret: before[before.length - 1].length });
    } else if (row.kind === 'text' && /(^|\n)\s*(?:(?:[-*]\s+)?\[[ xX]?\]|>[ \t])/.test(value)) {
      const before = parseNote(value.slice(0, field.selectionStart));
      commit(next, { index: index + before.length - 1, caret: before[before.length - 1].text.length });
    } else {
      change({ body: noteBody(next) }, 'row-' + index);
    }
  };

  const onRowKey = (index: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const row = rows[index];
    if (e.nativeEvent.isComposing) return;
    const { selectionStart, selectionEnd } = e.currentTarget;
    if (e.key === 'Enter' && row.kind !== 'text') {
      e.preventDefault();
      const next = [...rows];
      const first = row.text.slice(0, selectionStart);
      const rest = row.text.slice(selectionEnd);
      next.splice(index, 1, { ...row, text: first }, newBlock(row.kind === 'check' ? 'check' : 'text', rest));
      commit(next, { index: index + 1, caret: 0 });
    } else if (e.key === 'Backspace' && !row.text && (row.kind !== 'text' || rows.length > 1)) {
      e.preventDefault();
      remove(index, true);
    } else if (
      (e.key === 'ArrowUp' && selectionEnd === 0) ||
      (e.key === 'ArrowDown' && selectionStart === row.text.length)
    ) {
      const visible = expanded ? [...open, ...checked] : open;
      const dir = e.key === 'ArrowUp' ? -1 : 1;
      const dest = visible[visible.indexOf(index) + dir];
      if (dest !== undefined) {
        e.preventDefault();
        focus({ index: dest, caret: dir > 0 ? 0 : undefined });
      }
    }
  };

  const move = (from: number, to: number, keyboard = false) => {
    const moved = moveCheck(rows, from, to);
    if (moved !== rows) commit(moved, keyboard ? { index: to, grip: true } : undefined);
    setDrag(null);
  };

  const renderRow = (index: number) => {
    const row = rows[index];
    const group = row.done ? checked : items;
    const label =
      row.kind === 'check'
        ? 'List item ' + (group.indexOf(index) + 1)
        : row.kind === 'quote'
          ? tr('thoughts.passageLabel')
          : tr('aria.myThought');
    const name = row.text.trim() || label;
    const target = drag && drag.from !== index && drag.to === index;
    return (
      <div
        key={index}
        data-row={index}
        className={[
          'note-row',
          'note-row--' + row.kind,
          row.done && 'is-done',
          drag?.from === index && 'is-moving',
          target && (drag.from < index ? 'drop-after' : 'drop-before'),
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {row.kind === 'check' && (
          <>
            <button
              type="button"
              className="item-grip"
              aria-label={tr('aria.moveNamed', { name })}
              title={tr('aria.dragReorder')}
              disabled={group.length < 2}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary) return;
                e.preventDefault();
                e.currentTarget.parentElement!.style.setProperty('--lift', '0px');
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ from: index, to: index, start: e.clientY + page.current!.scrollTop });
              }}
              onPointerMove={(e) => {
                if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const container = page.current!;
                const bounds = container.getBoundingClientRect();
                if (e.clientY < bounds.top + 40) container.scrollTop -= 12;
                if (e.clientY > bounds.bottom - 40) container.scrollTop += 12;
                const moving = e.currentTarget.parentElement!;
                moving.style.setProperty('--lift', e.clientY + container.scrollTop - drag.start + 'px');
                const over = document
                  .elementFromPoint(bounds.left + bounds.width / 2, e.clientY)
                  ?.closest<HTMLElement>('[data-row]');
                const to = Number(over?.dataset.row);
                const dest = over && container.contains(over) && group.includes(to) ? to : index;
                if (dest !== drag.to) setDrag({ ...drag, to: dest });
              }}
              onPointerUp={() => {
                if (drag) move(index, drag.to);
              }}
              onLostPointerCapture={() => setDrag(null)}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                const to = group[group.indexOf(index) + (e.key === 'ArrowUp' ? -1 : 1)];
                if (to !== undefined) move(index, to, true);
              }}
            >
              <GripVertical size={18} />
            </button>
            <label className="item-check">
              <input
                type="checkbox"
                checked={row.done}
                aria-label={name}
                onChange={() => commit(rows.map((r, i) => (i === index ? toggleCheck(r) : r)))}
              />
            </label>
          </>
        )}
        <AutoField
          addedTo
          aria-label={row.done ? tr('aria.checkedNamed', { name: label }) : label}
          className="note-row-field"
          placeholder={
            row.kind === 'check'
              ? tr('thoughts.listItem')
              : row.kind === 'quote'
                ? tr('thoughts.passagePlaceholder')
                : tr('thoughts.bodyPlaceholder')
          }
          value={row.text}
          onChange={(e) => edit(index, e.currentTarget)}
          onKeyDown={(e) => onRowKey(index, e)}
          onBlur={(e) => {
            if (row.text.includes('#') || row.text.includes('[[')) {
              syncInlineTagsAndWikiLinks(row.text);
            }
            if (row.kind !== 'check' || row.text.trim() || rows.length <= 1) return;
            const nextEl = e.relatedTarget as HTMLElement | null;
            if (nextEl && nextEl.closest('[data-row="' + index + '"]')) return;
            remove(index);
          }}
        />
        {row.kind !== 'text' && (
          <button
            type="button"
            className="row-remove"
            aria-label={tr('aria.removeNamed', { name })}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => remove(index)}
          >
            <X size={17} />
          </button>
        )}
      </div>
    );
  };

  const canvasLabel = pinnedOnCanvas ? tr('thoughts.seeOnCanvas') : tr('thoughts.putOnCanvas');
  const panelTitle =
    panel === 'tags' ? tr('thoughts.tags') : panel === 'links' ? tr('thoughts.links') : panel === 'move' ? tr('thoughts.moveTo') : tr('thoughts.options');
  const safeUrl = safeHttpUrl(thought.sourceUrl);
  const fetchedForUrlRef = useRef<string>('');

  // Auto-fetch thumbnail/title/author once when a Thought has a link URL without real metadata yet
  useEffect(() => {
    const needsTitle = isGenericSourceTitle(thought.sourceTitle, safeUrl ?? undefined);
    const needsMeta = !thought.sourceThumbnailUrl || needsTitle || !thought.sourceAuthor;
    if (!safeUrl || !needsMeta || fetchedForUrlRef.current === safeUrl) return;
    fetchedForUrlRef.current = safeUrl;
    let active = true;
    void fetchLinkPreview(safeUrl).then((meta) => {
      if (!active) return;
      const cur = latestThoughtRef.current;
      const patch: Partial<Thought> = {};
      if (meta.thumbnailUrl && !cur.sourceThumbnailUrl) patch.sourceThumbnailUrl = meta.thumbnailUrl;
      if (meta.title && isGenericSourceTitle(cur.sourceTitle, safeUrl)) patch.sourceTitle = meta.title;
      if (meta.author && !cur.sourceAuthor) patch.sourceAuthor = meta.author;
      if (meta.description && !cur.passage && /x\.com|twitter\.com/i.test(safeUrl)) {
        patch.passage = meta.description;
      } else if (meta.description && !cur.sourceMeta) patch.sourceMeta = meta.description;
      if (Object.keys(patch).length > 0) {
        onChange({ ...cur, ...patch, updatedAt: Date.now() });
      }
    });
    return () => {
      active = false;
    };
  }, [safeUrl, thought.sourceThumbnailUrl, thought.sourceTitle, thought.sourceAuthor, fetchLinkPreview, onChange]);

  const checklist = () => {
    commit(total
      ? rows.map((r) => (r.kind === 'check' ? newBlock('text', r.text) : r))
      : rows.flatMap((r) => (r.kind === 'text' ? r.text.split('\n').map((line) => newBlock('check', line)) : r)));
  };
  const format = (
    <div className="thought-format-bar" role="group" aria-label={tr('thoughts.format')}>
      <button type="button" onClick={() => insertSnippet('**', '**')}><Bold size={16} /> {tr('thoughts.bold')}</button>
      <button type="button" onClick={() => insertSnippet('## ')}><Heading2 size={16} /> {tr('thoughts.heading')}</button>
      <button type="button" onClick={() => insertSnippet('- ')}><List size={16} /> {tr('thoughts.bullet')}</button>
      <button type="button" onClick={checklist}><ListChecks size={16} /> {total ? tr('thoughts.removeChecks') : tr('thoughts.makeChecklist')}</button>
    </div>
  );
  /** Under the title on a laptop, where the eyes are, and above the keyboard on a phone, where the thumbs are. */
  const tools = (
    <div className={wide ? 'note-tools-top' : 'note-tools-bottom'}>
      {!wide && showFormat && format}
      <div className="note-tools" role="group" aria-label={tr('aria.thoughtTools')}>
        <button type="button" className={showFormat ? 'is-active' : undefined} aria-pressed={showFormat} onClick={() => setShowFormat((v) => !v)}>
          <Bold size={17} /> {tr('thoughts.format')}
        </button>
        <button type="button" onClick={() => insert('check')}>
          <ListChecks size={19} /> {tr('thoughts.addChecklist')}
        </button>
        <button type="button" onClick={() => fileInputRef.current?.click()}>
          <ImagePlus size={18} /> {tr('thoughts.addImage')}
        </button>
        <button type="button" className={showPassage ? 'is-active' : undefined} aria-pressed={showPassage} onClick={() => setShowPassage((v) => !v)}>
          <Quote size={17} /> {tr('thoughts.addPassage')}
        </button>
        <button type="button" className={showSource ? 'is-active' : undefined} aria-pressed={showSource} onClick={() => setShowSource((v) => !v)}>
          <BookOpen size={17} /> {tr('thoughts.addSource')}
        </button>
        <button ref={tagsRef} type="button" aria-haspopup="dialog" aria-expanded={panel === 'tags'} onClick={() => toggle('tags')}>
          <Tag size={17} /> {tr('thoughts.tags')}
        </button>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={triggerWikiFromButton} title={tr('thoughts.mentionHint')}>
          <span className="note-tools__sign" aria-hidden="true">[[</span> {tr('thoughts.mention')}
        </button>
        <button ref={linksRef} type="button" aria-haspopup="dialog" aria-expanded={panel === 'links'} onClick={() => toggle('links')} title={tr('thoughts.linksHint')}>
          <Waypoints size={18} /> {linkCount ? `${tr('thoughts.links')} (${linkCount})` : tr('thoughts.links')}
        </button>
      </div>
      {wide && showFormat && format}
    </div>
  );

  return (
    <div
      className="note-editor thought-editor"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void attachImages(Array.from(e.dataTransfer.files));
      }}
      onKeyDown={(e) => {
        if (panel || !(e.ctrlKey || e.metaKey)) return;
        const key = e.key.toLowerCase();
        if (key === 'z' || key === 'y') {
          e.preventDefault();
          restore(e.shiftKey || key === 'y');
        }
      }}
    >
      <header className="note-editor__bar">
        <button type="button" className="notes-back" onClick={onBack} aria-label={tr('aria.backToThoughts')}>
          <ArrowLeft size={22} />
        </button>
        {leading}
        <span className="thought-save-indicator" data-busy={saveState === 'saving'} aria-live="polite">
          {saveState === 'saving'
            ? tr('thoughts.savingStatus')
            : saveState === 'saved'
              ? (
                <>
                  <Check size={13} />
                  {tr('thoughts.savedStatus')}
                </>
              )
              : null}
        </span>
        <div className="note-editor__actions">
          <button
            type="button"
            aria-label={tr('aria.undo')}
            title={tr('aria.undo')}
            disabled={!history.current.past.length}
            onClick={() => restore()}
          >
            <Undo2 size={20} />
          </button>
          <button
            type="button"
            aria-label={tr('aria.redo')}
            title={tr('aria.redo')}
            disabled={!history.current.future.length}
            onClick={() => restore(true)}
          >
            <Redo2 size={20} />
          </button>
          <button
            type="button"
            aria-label={thought.pinned ? tr('aria.unpin') : tr('aria.pinToTop')}
            title={thought.pinned ? tr('aria.unpin') : tr('aria.pinToTop')}
            aria-pressed={thought.pinned}
            onClick={() => change({ pinned: !thought.pinned })}
          >
            <Pin size={19} fill={thought.pinned ? 'currentColor' : 'none'} />
          </button>
          <button type="button" aria-label={canvasLabel} title={canvasLabel} onClick={onCanvas}>
            <LayoutGrid size={19} />
          </button>
          {claude}
          <button ref={optionsRef} type="button" aria-label={tr('aria.options')} title={tr('aria.options')} aria-haspopup="dialog" aria-expanded={panel === 'options' || panel === 'move'} onClick={() => setPanel(panel === 'options' || panel === 'move' ? null : 'options')}>
            <Ellipsis size={21} />
          </button>
        </div>
      </header>

      <div className="note-page" ref={page}>
        {showBearPrompt && !thought.body.trim() && (
          <BearPrompt mood="curious" size={40} line={tr('bear.afterShare')} className="bear-prompt--compact" />
        )}

        <TitleField
          className="note-title-input"
          placeholder={tr('thoughts.titlePlaceholder')}
          aria-label={tr('aria.thoughtTitle')}
          value={thought.title ?? ''}
          maxLength={200}
          onChange={(e) => change({ title: e.target.value }, 'title')}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (open.length) focus({ index: open[0] });
            else insert('text');
          }}
        />

        {wide && tools}

        {looseTags.length > 0 && (
          <div className="tag-strip">
            {looseTags.map((tagName) => (
              <button
                key={tagName}
                type="button"
                className="tag-pill"
                title={tr('thoughts.filterByTag', { tag: tagName })}
                onClick={() => onFilterByTag(tagName)}
              >
                #{tagName}
              </button>
            ))}
          </div>
        )}

        {thought.tags.includes('prompt') && <PromptBar body={thought.body} promptFor={thought.promptFor} onToast={onToast} />}
        {thought.byClaude && <p className="thought-by"><ByClaude by={thought.byClaude} /></p>}

        {/* My thought (always first & primary) */}
        <div className="note-rows">
          {open.map(renderRow)}
          {wikiState && (
            <div className="wiki-popover" role="listbox" aria-label={tr('aria.linkThought')}>
              {wikiCandidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  className="wiki-popover__item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyWikiChoice(cand)}
                >
                  <Link2 size={13} />
                  <span>{thoughtHeadline(cand)}</span>
                </button>
              ))}
              {wikiState.trigger.query.trim().length > 0 && (
                <button
                  type="button"
                  className="wiki-popover__item wiki-popover__create"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const created = onCreateAndLinkThought(wikiState.trigger.query.trim());
                    applyWikiChoice(created);
                  }}
                >
                  <Plus size={13} />
                  <span>{tr('thoughts.createNamed', { name: wikiState.trigger.query.trim() })}</span>
                </button>
              )}
              {wikiCandidates.length === 0 && !wikiState.trigger.query.trim() && (
                <span className="wiki-popover__empty">{tr('thoughts.linkHint')}</span>
              )}
            </div>
          )}
          {total > 0 && (
            <button type="button" className="add-list-item" onClick={() => insert('check')}>
              <Plus size={20} /> {tr('thoughts.listItem')}
            </button>
          )}
          {checked.length > 0 && (
            <>
              <button
                type="button"
                className="checked-heading"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <ChevronDown size={18} />
                {tr(pluralKey('thoughts.checkedItems', checked.length), { count: checked.length })}
              </button>
              {expanded && checked.map(renderRow)}
            </>
          )}
        </div>

        {/* Images attached to this thought */}
        {thought.attachments && thought.attachments.length > 0 && (
          <div className="thought-attachments">
            {thought.attachments.map((att) => {
              const src = att.imageUrl?.startsWith('blob:') ? att.imageUrl : safeImageUrl(att.imageUrl);
              return (
                <figure key={att.id} className={`thought-attachment ${att.uploading ? 'is-uploading' : ''}`}>
                  {src ? (
                    <img src={src} alt={att.caption || ''} loading="lazy" decoding="async" />
                  ) : (
                    <div className="thought-attachment__placeholder">{tr('thoughts.imageGone')}</div>
                  )}
                  {att.uploading && <span className="thought-attachment__badge">{tr('thoughts.savingStatus')}</span>}
                  {!att.uploading && (
                    <button
                      type="button"
                      className="thought-attachment__remove"
                      aria-label={tr('aria.removeImage')}
                      onClick={() => removeAttachment(att.id)}
                    >
                      <X size={14} />
                    </button>
                  )}
                </figure>
              );
            })}
          </div>
        )}

        {/* Quoted passage — ALWAYS kept visually apart from "my thought" */}
        {(showPassage || thought.passage) && (
          <div className="thought-passage-box">
            <div className="thought-passage-box__head">
              <span className="thought-section-label">
                <Quote size={13} />
                {tr('thoughts.passageLabel')}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={tr('aria.removeQuote')}
                onClick={() => {
                  setShowPassage(false);
                  change({ passage: undefined });
                }}
              >
                <X size={14} />
              </button>
            </div>
            <AutoField
              className="thought-passage-input"
              placeholder={tr('thoughts.passagePlaceholder')}
              aria-label={tr('thoughts.passageLabel')}
              value={thought.passage ?? ''}
              onChange={(e) => change({ passage: e.target.value }, 'passage')}
            />
          </div>
        )}

        {/* Rich visual preview / embed for any linked social post or website */}
        {safeUrl && (
          <div className="thought-link-preview-wrap">
            <LinkPreviewCard
              url={safeUrl}
              title={thought.sourceTitle}
              author={thought.sourceAuthor}
              thumbnailUrl={thought.sourceThumbnailUrl}
              allowEmbed
            />
          </div>
        )}

        {/* Optional Source metadata (never duplicates the LinkPreviewCard Open button when a link card is already shown) */}
        {showSource && (
          <div className="thought-source-box">
            <div className="thought-source-box__head">
              <span className="thought-section-label">
                <BookOpen size={13} />
                {tr('thoughts.sourceLabel')}
              </span>
              {safeUrl && !thought.sourceUrl && (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-action-btn"
                >
                  <ExternalLink size={13} />
                  <span>{tr('common.open')}</span>
                </a>
              )}
            </div>
            <div className="thought-source-grid">
              <input
                type="text"
                autoComplete="off"
                className="field-input"
                placeholder={tr('thoughts.sourceWhere')}
                aria-label={tr('thoughts.sourceWhere')}
                value={thought.sourceTitle ?? ''}
                onChange={(e) => change({ sourceTitle: e.target.value || undefined }, 'sourceTitle')}
              />
              <input
                type="text"
                autoComplete="off"
                className="field-input"
                placeholder={tr('thoughts.sourceWho')}
                aria-label={tr('thoughts.sourceWho')}
                value={thought.sourceAuthor ?? ''}
                onChange={(e) => change({ sourceAuthor: e.target.value || undefined }, 'sourceAuthor')}
              />
              <input
                type="url"
                autoComplete="off"
                className="field-input thought-source-url"
                placeholder={tr('thoughts.sourceUrl')}
                aria-label={tr('thoughts.sourceUrl')}
                value={thought.sourceUrl ?? ''}
                onChange={(e) => change({ sourceUrl: e.target.value || undefined }, 'sourceUrl')}
              />
            </div>
          </div>
        )}

        {/* Both sides show connections (Backlinks) */}
        {backlinks.length > 0 && (
          <div className="thought-backlinks">
            <h4 className="thought-section-label">
              <Link2 size={13} />
              {tr('thoughts.connectedCount', { count: backlinks.length })}
            </h4>
            <div className="thought-backlinks__list">
              {backlinks.map((b) => (
                <button
                  key={b.connectionId}
                  type="button"
                  className="connected-chip"
                  onClick={() => onOpenThought(b.otherId, b.spaceId)}
                >
                  <Link2 size={12} />
                  <span>{b.label}</span>
                  {b.reason && b.reason !== 'linked' && <em className="linked-reason">{b.reason}</em>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Later lines (dated reflections added afterwards, also used by Home) */}
        <div className="thought-followups">
          {thought.followUps && thought.followUps.length > 0 && (
            <>
              <h4 className="thought-section-label">{tr('thoughts.laterLines')}</h4>
              <ul className="thought-followups__list">
                {thought.followUps.map((fu) => (
                  <li key={fu.id} className="thought-followup-item">
                    <span className="thought-followup-item__date">
                      {new Date(fu.createdAt).toLocaleDateString(lang === 'id' ? 'id-ID' : undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                    <p>{stripWikiBrackets(fu.text)}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!lateOpen && !thought.followUps?.length ? (
            <button type="button" className="btn btn--ghost btn--sm thought-followups__open" onClick={() => setLateOpen(true)}>
              <Plus size={15} aria-hidden="true" /><span>{tr('thoughts.laterLine')}</span>
            </button>
          ) : <form
            className="thought-followup-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!followUpDraft.trim()) return;
              onAddFollowUp(followUpDraft.trim());
              setFollowUpDraft('');
              markSaved();
            }}
          >
            <input
              type="text"
              autoComplete="off"
              className="field-input"
              ref={lateField}
              placeholder={tr('thoughts.addLinePlaceholder')}
              aria-label={tr('thoughts.addLinePlaceholder')}
              value={followUpDraft}
              onChange={(e) => setFollowUpDraft(e.target.value)}
            />
            <button type="submit" className="btn btn--secondary btn--sm" disabled={!followUpDraft.trim()}>
              <Send size={14} />
              <span>{tr('thoughts.addLineBtn')}</span>
            </button>
          </form>}
        </div>
      </div>

      {!wide && tools}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void attachImages(files);
        }}
      />

      {panel && (
        <Popover key={panel} anchor={panel === 'tags' ? tagsRef : panel === 'links' ? linksRef : optionsRef} label={panelTitle} titled={panel !== 'options'} className={`popover--${panel}`} onClose={() => setPanel(null)}>
            {panel === 'links' && children}
            {panel === 'options' && (
              <div className="note-commands">
                {checked.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        commit(rows.map((r) => (r.done ? toggleCheck(r) : r)));
                        setPanel(null);
                      }}
                    >
                      <CheckCheck size={18} />
                      {tr('thoughts.uncheckAll')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        commit(rows.filter((r) => !r.done));
                        setPanel(null);
                      }}
                    >
                      <X size={18} />
                      {tr('thoughts.removeChecked')}
                    </button>
                  </>
                )}
                {spaces.length > 0 && (
                  <button type="button" onClick={() => setPanel('move')}>
                    <FolderInput size={18} />
                    {tr('thoughts.moveTo')}…
                  </button>
                )}
                {onDuplicate && (
                  <button type="button" onClick={() => { setPanel(null); onDuplicate(); }}>
                    <CopyPlus size={18} />
                    {tr('thoughts.duplicate')}
                  </button>
                )}
                {(spaces.length > 0 || onDuplicate || checked.length > 0) && <hr />}
                <button type="button" className="btn--danger" onClick={() => { setPanel(null); onDelete(); }}>
                  <Trash2 size={18} />
                  {tr('thoughts.deleteConfirm')}
                </button>
              </div>
            )}
            {panel === 'move' && (
              <div className="note-commands">
                {spaces.map((s) => (
                  <button key={s.id} type="button" onClick={() => { setPanel(null); onMove(s.id); }}>
                    <SpaceMotifIcon motif={s.motif} accent={s.accent} size={20} />
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            {panel === 'tags' && (
              <>
                <form
                  className="tag-add-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const clean = tag.trim().toLowerCase().replace(/^#/, '').trim();
                    if (!clean || thought.tags.length >= 20) return;
                    if (!thought.tags.includes(clean)) change({ tags: [...thought.tags, clean] });
                    setTag('');
                  }}
                >
                  <input
                    type="text"
                    autoComplete="off"
                    className="field-input"
                    placeholder={tr('thoughts.addTag')}
                    aria-label={tr('thoughts.addTag')}
                    maxLength={40}
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                  />
                  <button className="btn btn--primary" disabled={!tag.trim() || thought.tags.length >= 20}>
                    {tr('tasks.add')}
                  </button>
                </form>
                <div className="tag-strip">
                  {thought.tags.map((tagName) => (
                    <button
                      key={tagName}
                      type="button"
                      className="tag-pill"
                      aria-label={tr('aria.removeTag', { tag: tagName })}
                      onClick={() => change({ tags: thought.tags.filter((v) => v !== tagName) })}
                    >
                      #{tagName}
                      <X size={14} />
                    </button>
                  ))}
                </div>
              </>
            )}
        </Popover>
      )}
    </div>
  );
}
