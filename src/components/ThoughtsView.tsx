import { plainTitle } from '../utils/plainTitle';
import { spaceThoughts as thoughtsIn } from '../utils/spaceItems';
import { StudioSelect } from './StudioSelect';
import React, { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
  PenTool,
  Pin,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, ShowToast, Thought } from '../types/workspace';
import { useLanguage, useT } from '../i18n/translations';
import { freeSpot } from '../utils/canvasGeometry';
import { friendlyError } from '../utils/friendlyError';
import { notePreview } from '../utils/noteBlocks';
import { safeImageUrl } from '../utils/safeUrl';
import { parseSocialEmbed, safeExternalThumbUrl } from '../utils/linkPreview';
import { thoughtHasSource, thoughtHeadline, thoughtMatchesQuery } from '../utils/thoughtsMigration';
import { encodeDesignTarget, parseDesignLinkLabel } from '../design/model/workspaceLinks';
import { resolveThoughtBacklinks, stripWikiBrackets, withoutTags } from '../utils/wikiLinks';
import { useStoredFlag } from '../utils/useStoredFlag';
import { cardLabel } from '../utils/workspaceText';
import { AutoField } from './AutoField';
import { BearPrompt } from './BearMascot';
import { AskClaude } from './AskClaude';
import { ByClaude } from './ClaudeParts';
import { ideaPrompt, ideaTasksPrompt } from '../utils/claudePrompt';
import { ThoughtEditor } from './ThoughtEditor';
import { VoiceCaptureButton } from './VoiceCaptureButton';

type ThoughtFilter = 'all' | 'source' | 'notes' | 'prompt';
/** The tag that makes a thought a kept prompt. Claude uses the same. */
const PROMPT = 'prompt';

interface ThoughtsViewProps {
  spaceId: string;
  selectedThoughtId: string | null;
  bearPromptThoughtId?: string | null;
  onSelectThought: (id: string | null) => void;
  onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void;
  /** Missing in the demo on the landing page. */
  onOpenClaudeSettings?: () => void;
  onToast: ShowToast;
}

export const ThoughtsView: React.FC<ThoughtsViewProps> = ({
  spaceId,
  selectedThoughtId,
  bearPromptThoughtId,
  onSelectThought,
  onOpenItem,
  onOpenClaudeSettings,
  onToast,
}) => {
  const {
    state,
    addThought,
    updateThought,
    deleteThought,
    addThoughtFollowUp,
    uploadMoodboardImage,
    addCanvasItem,
    addConnection,
    deleteConnection,
  } = useWorkspace();
  const tr = useT();
  const [lang] = useLanguage();

  const [quickDraft, setQuickDraft] = useState('');
  const [filter, setFilter] = useState<ThoughtFilter>('all');
  const [search, setSearch] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [linkTargetId, setLinkTargetId] = useState('');
  /** All spaces at once. Kept, so that a reload still finds the open thought. */
  const [everywhere, setEverywhere] = useStoredFlag('beruang:thoughts-everywhere');
  // Prompts are looked for wherever they are kept.
  const all = (everywhere || filter === 'prompt') && state.spaces.length > 1;
  const [listHidden, setListHidden] = useStoredFlag('beruang:notes-list-hidden');
  const [blankDraft, setBlankDraft] = useState<Thought | null>(null);
  const promotedDraftKeyRef = useRef<{ realId: string; stableKey: string } | null>(null);

  const spaceThoughts = useMemo(() => {
    return (all ? [...(state.thoughts ?? [])] : thoughtsIn(state, spaceId))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  }, [state.thoughts, spaceId, all]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of spaceThoughts) {
      for (const tag of t.tags) set.add(tag);
    }
    return Array.from(set).sort();
  }, [spaceThoughts]);

  const filtered = useMemo(() => {
    return spaceThoughts.filter((t) => {
      if (filter === 'source' && !thoughtHasSource(t)) return false;
      if (filter === 'notes' && thoughtHasSource(t)) return false;
      if (filter === 'prompt' && !t.tags.includes(PROMPT)) return false;
      if (activeTag && !t.tags.includes(activeTag)) return false;
      if (search.trim() && !thoughtMatchesQuery(t, search)) return false;
      return true;
    });
  }, [spaceThoughts, filter, activeTag, search]);

  const activeThought = useMemo<Thought | null>(() => {
    if (selectedThoughtId) {
      const found = spaceThoughts.find((t) => t.id === selectedThoughtId);
      if (found) return found;
    }
    return blankDraft && blankDraft.spaceId === spaceId ? blankDraft : null;
  }, [spaceThoughts, selectedThoughtId, blankDraft, spaceId]);

  /** The space of the open thought, which can be another one than the current. */
  const homeId = activeThought?.spaceId ?? spaceId;
  const isBlankDraftActive = Boolean(blankDraft && activeThought?.id === blankDraft.id);

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickDraft.trim();
    if (!text) return;
    setBlankDraft(null);
    const created = addThought(spaceId, { body: text });
    setQuickDraft('');
    setFilter('all');
    setActiveTag(null);
    setSearch('');
    onSelectThought(created.id);
    onToast(tr('bear.saved'));
  };

  const handleNewBlank = () => {
    const now = Date.now();
    setFilter('all');
    setActiveTag(null);
    setSearch('');
    onSelectThought(null);
    setBlankDraft({
      id: `draft-${now.toString(36)}`,
      spaceId,
      title: '',
      body: '',
      tags: [],
      pinned: false,
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleEditorChange = (next: Thought) => {
    if (blankDraft && next.id === blankDraft.id) {
      const hasContent = Boolean(
        next.title?.trim() ||
        next.body.trim() ||
        next.passage?.trim() ||
        next.sourceTitle?.trim() ||
        next.sourceAuthor?.trim() ||
        next.sourceUrl?.trim() ||
        next.tags.length > 0 ||
        (next.attachments && next.attachments.length > 0)
      );
      if (!hasContent) {
        setBlankDraft(next);
        return;
      }
      const created = addThought(spaceId, {
        title: next.title,
        body: next.body,
        passage: next.passage,
        sourceTitle: next.sourceTitle,
        sourceAuthor: next.sourceAuthor,
        sourceUrl: next.sourceUrl,
        sourceThumbnailUrl: next.sourceThumbnailUrl,
        sourceMeta: next.sourceMeta,
        attachments: next.attachments,
        tags: next.tags,
        pinned: next.pinned,
      });
      promotedDraftKeyRef.current = { realId: created.id, stableKey: blankDraft.id };
      setBlankDraft(null);
      onSelectThought(created.id);
      return;
    }
    updateThought(next);
  };

  const handlePinOnCanvas = (thought: Thought) => {
    const existing = state.canvasItems.find((ci) => ci.spaceId === thought.spaceId && ci.refNoteId === thought.id);
    if (existing) {
      onOpenItem('canvas_item', existing.id, thought.spaceId);
      return;
    }
    const spot = freeSpot(
      state.canvasItems.filter((c) => c.spaceId === thought.spaceId),
      300,
      196
    );
    const created = addCanvasItem({
      spaceId: thought.spaceId,
      kind: 'note_ref',
      x: spot.x,
      y: spot.y,
      width: 300,
      height: 196,
      tone: 'cobalt',
      title: thoughtHeadline(thought),
      content: '',
      refNoteId: thought.id,
    });
    onToast(tr('thoughts.putOnCanvas'), () => onOpenItem('canvas_item', created.id, thought.spaceId), tr('settings.openImage'));
  };

  const handleDelete = (thought: Thought) => {
    if (blankDraft && thought.id === blankDraft.id) {
      setBlankDraft(null);
      return;
    }
    onSelectThought(null);
    onToast(tr('toast.deletedNamed', { name: thoughtHeadline(thought) }), deleteThought(thought.id));
  };

  const latest = useRef(state.thoughts);
  latest.current = state.thoughts;
  const nowOf = (thought: Thought) => latest.current?.find((t) => t.id === thought.id) ?? thought;

  const handleMove = (thought: Thought, to: string) => {
    const from = thought.spaceId;
    const space = state.spaces.find((s) => s.id === to);
    updateThought({ ...nowOf(thought), spaceId: to });
    if (!all) onSelectThought(null);
    onToast(tr('thoughts.moved', { space: space?.name ?? '' }), () => { updateThought({ ...nowOf(thought), spaceId: from }); onSelectThought(thought.id); });
  };

  const handleDuplicate = async (thought: Thought) => {
    const { title, body, passage, sourceTitle, sourceAuthor, sourceUrl, sourceThumbnailUrl, sourceMeta, tags, followUps, attachments = [] } = thought;
    const copy = addThought(thought.spaceId, { title: title?.trim() ? tr('thoughts.copyOf', { name: title.trim() }) : '', body, passage, sourceTitle, sourceAuthor, sourceUrl, sourceThumbnailUrl, sourceMeta, tags, followUps });
    onSelectThought(copy.id);
    onToast(tr('thoughts.duplicated'), () => { onSelectThought(thought.id); deleteThought(copy.id); });
    if (!attachments.length) return;
    try {
      // Every thought has photos of its own: deleting one deletes its files.
      const photos = await Promise.all(attachments.map(async ({ caption, ...photo }, i) => {
        const id = `att-${Date.now().toString(36)}-${i}`;
        if (!photo.storageId || !photo.imageUrl) return { ...photo, id, caption };
        const file = await (await fetch(photo.imageUrl)).blob();
        const up = await uploadMoodboardImage(new File([file], photo.fileName ?? 'photo', { type: file.type }));
        return { id, caption, storageId: up.storageId, imageUrl: up.imageUrl || undefined, width: up.width, height: up.height, originalSizeBytes: up.originalSizeBytes, fileName: up.fileName };
      }));
      if (latest.current?.some((t) => t.id === copy.id)) updateThought({ ...nowOf(copy), attachments: photos });
    } catch (err) {
      onToast(friendlyError(err, tr('toast.imageFailed')));
    }
  };

  // Linked items (connections + tasks referencing this thought)
  const linkedItems = useMemo(() => {
    if (!activeThought) return [];
    const results: Array<{
      key: string;
      connectionId?: string;
      kind: EntityKind;
      id: string;
      label: string;
      reason?: string;
    }> = [];

    for (const c of state.connections) {
      if (c.fromId === activeThought.id || c.toId === activeThought.id) {
        const otherId = c.fromId === activeThought.id ? c.toId : c.fromId;
        const otherType = c.fromId === activeThought.id ? c.toType : c.fromType;
        let label = '';
        if (otherType === 'thought' || otherType === 'note' || otherType === 'commonplace') {
          const th = (state.thoughts ?? []).find((x) => x.id === otherId);
          if (!th) continue;
          label = thoughtHeadline(th);
        } else if (otherType === 'todo') {
          const td = state.todos.find((x) => x.id === otherId);
          if (!td) continue;
          label = plainTitle(td.title);
        } else if (otherType === 'design') {
          const parsed = parseDesignLinkLabel(c.label);
          results.push({
            key: c.id,
            connectionId: c.id,
            kind: 'design',
            id: encodeDesignTarget(otherId, parsed.nodeId),
            label: parsed.display,
            reason: parsed.nodeId ? tr('map.layer') : tr('map.design'),
          });
          continue;
        } else {
          const ci = state.canvasItems.find((x) => x.id === otherId);
          if (!ci) continue;
          label = cardLabel(ci, tr('board.photoTitle'), tr('board.untitledCard'));
        }
        results.push({
          key: c.id,
          connectionId: c.id,
          kind: otherType === 'note' || otherType === 'commonplace' ? 'thought' : otherType,
          id: otherId,
          label,
          reason: c.label,
        });
      }
    }

    for (const td of state.todos) {
      if (td.linkedNoteId === activeThought.id && !results.some((r) => r.id === td.id)) {
        results.push({
          key: `todo-${td.id}`,
          kind: 'todo',
          id: td.id,
          label: plainTitle(td.title),
          reason: tr('map.task'),
        });
      }
    }
    return results;
  }, [activeThought, state.connections, state.thoughts, state.todos, state.canvasItems, lang]);

  const linkCandidates = useMemo(() => {
    if (!activeThought) return [];
    const linkedSet = new Set(linkedItems.map((l) => l.id));
    linkedSet.add(activeThought.id);
    const others: Array<{ id: string; kind: EntityKind; label: string }> = [];
    for (const t of state.thoughts ?? []) {
      if (!linkedSet.has(t.id)) {
        others.push({ id: t.id, kind: 'thought', label: tr('link.thought', { name: thoughtHeadline(t) }) });
      }
    }
    for (const td of state.todos) {
      if (!td.done && !linkedSet.has(td.id)) {
        others.push({ id: td.id, kind: 'todo', label: tr('link.task', { name: plainTitle(td.title) }) });
      }
    }
    for (const ci of state.canvasItems) {
      if (ci.kind !== 'note_ref' && ci.kind !== 'todo_list' && !linkedSet.has(ci.id)) {
        others.push({ id: ci.id, kind: 'canvas_item', label: tr('link.card', { name: cardLabel(ci, tr('board.photoTitle'), tr('board.untitledCard')) }) });
      }
    }
    return others;
  }, [activeThought, linkedItems, state.thoughts, state.todos, state.canvasItems]);

  const activeBacklinks = useMemo(
    () => (activeThought ? resolveThoughtBacklinks(activeThought.id, state.connections, state.thoughts ?? []) : []),
    [activeThought, state.connections, state.thoughts]
  );

  const pinnedOnCanvas = Boolean(
    activeThought && state.canvasItems.some((ci) => ci.spaceId === homeId && ci.refNoteId === activeThought.id)
  );

  return (
    <section
      className={`notes-layout thoughts-layout ${activeThought ? 'has-selection' : ''} ${listHidden && activeThought ? 'is-list-hidden' : ''}`}
      aria-label={tr('thoughts.title')}
    >
      <aside className="notes-list-pane">
        <div className="notes-list-heading">
          <h2>{tr('thoughts.title')}</h2>
          <button type="button" className="btn btn--secondary btn--sm" onClick={handleNewBlank}>
            <Plus size={15} />
            <span>{tr('thoughts.newThought')}</span>
          </button>
        </div>

        {/* Fast 1-line quick thought capture */}
        <form className="thought-quick-bar" onSubmit={handleQuickAdd}>
          <AutoField
            className="thought-quick-bar__input"
            placeholder={tr('thoughts.quickPlaceholder')}
            aria-label={tr('thoughts.quickPlaceholder')}
            value={quickDraft}
            onChange={(e) => setQuickDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (quickDraft.trim()) handleQuickAdd(e);
              }
            }}
          />
          <VoiceCaptureButton
            compact
            onTranscript={(spoken) =>
              setQuickDraft((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
            }
          />
          <button type="submit" className="btn btn--primary btn--sm" disabled={!quickDraft.trim()}>
            <Send size={14} />
            <span>{tr('thoughts.quickSave')}</span>
          </button>
        </form>

        {state.spaces.length > 1 && (
          <div className="filter-tabs" role="group" aria-label={tr('thoughts.whichSpaces')}>
            <button type="button" className={`filter-tab ${all ? '' : 'is-active'}`} aria-pressed={!all} onClick={() => { setEverywhere(false); if (filter === 'prompt') setFilter('all'); }}>{tr('tasks.thisSpace')}</button>
            <button type="button" className={`filter-tab ${all ? 'is-active' : ''}`} aria-pressed={all} onClick={() => setEverywhere(true)}>{tr('tasks.allSpaces')}</button>
          </div>
        )}

        {/* One-tap filters */}
        <div className="filter-tabs thought-filters" role="group" aria-label={tr('aria.filterThoughts')}>
          {(
            [
              ['all', tr('thoughts.filterAll')],
              ['source', tr('thoughts.filterSource')],
              ['notes', tr('thoughts.filterNotes')],
              ['prompt', tr('thoughts.filterPrompt')],
            ] as [ThoughtFilter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`filter-tab ${filter === id ? 'is-active' : ''}`}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="search-box">
          <Search size={15} />
          <input
            type="search"
            autoComplete="off"
            placeholder={tr('thoughts.searchPlaceholder')}
            aria-label={tr('thoughts.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {allTags.length > 0 && (
          <div className="tag-filter-strip">
            {allTags.map((tagName) => (
              <button
                key={tagName}
                type="button"
                className={`tag-pill ${activeTag === tagName ? 'is-active' : ''}`}
                aria-pressed={activeTag === tagName}
                onClick={() => setActiveTag((cur) => (cur === tagName ? null : tagName))}
              >
                #{tagName}
              </button>
            ))}
          </div>
        )}

        <div className="notes-list">
          {filtered.length === 0 ? (
            <div className="empty-panel">
              <BearPrompt mood="calm" size={40} line={tr(filter === 'prompt' ? 'thoughts.noPrompts' : spaceThoughts.length ? 'thoughts.noneFound' : 'bear.emptyThoughts')} />
            </div>
          ) : (
            filtered.map((th) => {
              const preview = notePreview(th.body || '');
              const headline = thoughtHeadline(th);
              const srcLow = (th.sourceTitle || '').trim().toLowerCase();
              const headLow = headline.trim().toLowerCase();
              const passLow = (th.passage || '').trim().toLowerCase();
              const showSrcTitle =
                Boolean(srcLow) &&
                srcLow !== headLow &&
                !headLow.includes(srcLow) &&
                !srcLow.includes(headLow) &&
                (!passLow || (!passLow.includes(srcLow) && !srcLow.includes(passLow)));
              const sourceLine = [th.sourceAuthor, showSrcTitle ? th.sourceTitle : '']
                .filter(Boolean)
                .join(' · ');
              const thumb = th.attachments?.[0]?.imageUrl
                ? safeImageUrl(th.attachments[0].imageUrl)
                : safeExternalThumbUrl(th.sourceThumbnailUrl) ??
                  safeExternalThumbUrl(parseSocialEmbed(th.sourceUrl)?.instantThumbnailUrl) ??
                  undefined;

              return (
                <button
                  key={th.id}
                  type="button"
                  className={`note-list-item thought-card ${activeThought?.id === th.id ? 'is-current' : ''}`}
                  onClick={() => {
                    setBlankDraft(null);
                    onSelectThought(th.id);
                  }}
                >
                  <div className="note-list-item__head">
                    <strong className="thought-card__main">{withoutTags(headline, th.tags)}</strong>
                    {th.pinned && <Pin size={13} className="pin-mark" />}
                  </div>

                  {th.title?.trim() && preview.text && (
                    <p className="thought-card__body">{stripWikiBrackets(preview.text).slice(0, 120)}</p>
                  )}

                  {th.passage && (
                    <p className="thought-card__passage">“{th.passage.slice(0, 110)}”</p>
                  )}

                  {th.needsThought && !th.body.trim() && (
                    <span className="thought-waiting-chip">{tr('thoughts.waitingBadge')}</span>
                  )}

                  {thumb && (
                    <div className="thought-card__thumb">
                      <img src={thumb} alt="" loading="lazy" decoding="async" />
                      {th.attachments && th.attachments.length > 1 && (
                        <span>
                          <ImageIcon size={11} /> +{th.attachments.length - 1}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="thought-card__meta">
                    {all && <span className="thought-card__space">{state.spaces.find((s) => s.id === th.spaceId)?.name}</span>}
                    {th.addedByName && th.isFromSharedSpace && (
                      <span className="thought-card__author">{tr('thoughts.addedBy', { name: th.addedByName })}</span>
                    )}
                    <ByClaude by={th.byClaude} />
                    {sourceLine && <span className="thought-card__source">{sourceLine}</span>}
                    {preview.total > 0 && (
                      <span className="note-progress">
                        {preview.done}/{preview.total}
                      </span>
                    )}
                    {th.followUps && th.followUps.length > 0 && (() => {
                      const n = th.followUps.length;
                      const fullLabel =
                        n === 1 ? tr('thoughts.laterLineOne') : tr('thoughts.laterLinesCount', { count: n });
                      const shortUnit = n === 1 ? tr('thoughts.lineShort') : tr('thoughts.linesShort');
                      return (
                        <span
                          className="thought-card__lines"
                          title={fullLabel}
                          aria-label={fullLabel}
                        >
                          +{n} {shortUnit}
                        </span>
                      );
                    })()}
                  </div>

                  {th.tags.length > 0 && (
                    <div className="tag-strip tag-strip--compact">
                      {th.tags.slice(0, 4).map((t) => (
                        <span key={t} className="tag-pill tag-pill--static">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </aside>

      <div className="note-editor-pane">
        {activeThought ? (
          <ThoughtEditor
            key={
              promotedDraftKeyRef.current?.realId === activeThought.id
                ? promotedDraftKeyRef.current.stableKey
                : activeThought.id
            }
            thought={activeThought}
            allThoughts={state.thoughts ?? []}
            backlinks={activeBacklinks}
            onChange={handleEditorChange}
            onAddFollowUp={(text) => {
              if (isBlankDraftActive) {
                const created = addThought(spaceId, { body: text });
                setBlankDraft(null);
                onSelectThought(created.id);
                return;
              }
              addThoughtFollowUp(activeThought.id, text);
            }}
            onLinkThought={(targetId, reason) => {
              if (isBlankDraftActive) return;
              addConnection(homeId, activeThought.id, 'thought', targetId, 'thought', reason || 'linked');
            }}
            onCreateAndLinkThought={(title) => addThought(homeId, { title, body: '' })}
            onOpenThought={(id, spId) => onOpenItem('thought', id, spId)}
            onUploadImage={uploadMoodboardImage}
            onBack={() => {
              setBlankDraft(null);
              onSelectThought(null);
            }}
            onCanvas={() => {
              if (isBlankDraftActive) {
                const created = addThought(spaceId, { title: activeThought.title, body: activeThought.body });
                setBlankDraft(null);
                onSelectThought(created.id);
                handlePinOnCanvas(created);
                return;
              }
              handlePinOnCanvas(activeThought);
            }}
            onDelete={() => handleDelete(activeThought)}
            onDuplicate={isBlankDraftActive ? undefined : () => void handleDuplicate(activeThought)}
            spaces={isBlankDraftActive || activeThought.isFromSharedSpace ? [] : state.spaces.filter((s) => !s.isShared && s.id !== activeThought.spaceId)}
            onMove={(to) => handleMove(activeThought, to)}
            onToast={onToast}
            onFilterByTag={(tagName) => {
              setActiveTag((cur) => (cur === tagName ? null : tagName));
              if (window.matchMedia('(max-width: 960px)').matches) onSelectThought(null);
            }}
            pinnedOnCanvas={pinnedOnCanvas}
            linkCount={linkedItems.length}
            showBearPrompt={bearPromptThoughtId === activeThought.id}
            claude={onOpenClaudeSettings && !isBlankDraftActive && !activeThought.isFromSharedSpace && !activeThought.tags.includes('prompt') && Boolean(activeThought.body.trim() || activeThought.passage) && (
              <AskClaude icon className="note-editor__claude" onToast={onToast} onOpenSettings={onOpenClaudeSettings} choices={[
                { label: 'claude.ask.idea', prompt: (l) => ideaPrompt({ id: activeThought.id, title: thoughtHeadline(activeThought) }, l) },
                { label: 'claude.ask.ideaTasks', prompt: (l) => ideaTasksPrompt({ id: activeThought.id, title: thoughtHeadline(activeThought) }, l) },
              ]} />
            )}
            leading={
              <button
                type="button"
                className="icon-btn list-fold"
                aria-label={listHidden ? tr('aria.showList') : tr('aria.hideList')}
                title={listHidden ? tr('aria.showList') : tr('aria.hideList')}
                onClick={() => setListHidden(!listHidden)}
              >
                {listHidden ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
              </button>
            }
          >
            <div className="thought-links-sheet">
              {linkedItems.length > 0 && (
                <ul className="linked-list">
                  {linkedItems.map((item) => (
                    <li key={item.key} className="linked-list__row">
                      <button
                        type="button"
                        className="connected-chip"
                        onClick={() => onOpenItem(item.kind, item.id)}
                      >
                        {item.kind === 'todo' ? (
                          <CheckSquare size={14} />
                        ) : item.kind === 'design' ? (
                          <PenTool size={14} />
                        ) : item.kind === 'canvas_item' ? (
                          <LayoutGrid size={14} />
                        ) : (
                          <FileText size={14} />
                        )}
                        <span>{item.label}</span>
                        {item.reason && item.reason !== 'linked' && <em className="linked-reason">{item.reason}</em>}
                        <ExternalLink size={12} />
                      </button>
                      {item.connectionId && (
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          aria-label={tr('aria.removeLink')}
                          onClick={() => onToast(tr('toast.linkRemoved'), deleteConnection(item.connectionId!))}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {linkCandidates.length > 0 && (
                <form
                  className="tag-add-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const picked = linkCandidates.find((c) => c.id === linkTargetId);
                    if (!picked) return;
                    addConnection(homeId, activeThought.id, 'thought', picked.id, picked.kind, 'linked');
                    setLinkTargetId('');
                    onToast(tr('toast.linked'));
                  }}
                >
                  <StudioSelect
                    className="field-select"
                    aria-label={tr('aria.linkAnotherItem')}
                    value={linkTargetId}
                    onChange={setLinkTargetId}
                    options={[
                      { value: '', label: tr('link.choose') },
                      ...linkCandidates.map(c => ({ value: c.id, label: c.label })),
                    ]}
                  />
                  <button type="submit" className="btn btn--primary" disabled={!linkTargetId}>
                    <Link2 size={15} />
                    <span>{tr('link.action')}</span>
                  </button>
                </form>
              )}
            </div>
          </ThoughtEditor>
        ) : (
          <div className="thoughts-empty-stage">
            <p className="muted-hint">{tr('thoughts.selectPrompt')}</p>
          </div>
        )}
      </div>
    </section>
  );
};
