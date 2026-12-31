import { readUrl } from '../utils/safeUrl';
import { StudioSelect } from './StudioSelect';
import { StudioDialog } from './StudioDialog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, ImagePlus, Link2, Send, WifiOff, X } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { useT } from '../i18n/translations';
import {
  classifySourceUrl,
  clearCaptureDraft,
  clearPendingShare,
  queueOfflineThought,
  readCaptureDraft,
  saveCaptureDraft,
  type SharedPayload,
} from '../utils/shareTarget';
import { normalizeUrlForMatch, thoughtHeadline } from '../utils/thoughtsMigration';
import { BearPrompt } from './BearMascot';
import { LinkPreviewCard } from './LinkPreviewCard';
import { VoiceCaptureButton } from './VoiceCaptureButton';
import { TaskGuessLine } from './TaskText';
import { askToRemind } from '../utils/reminders';
import { readTask, readTodoLines } from '../utils/taskText';

interface ShareCaptureScreenProps {
  initialShare: SharedPayload | null;
  defaultSpaceId: string;
  isOffline: boolean;
  standalone?: boolean;
  /** Opened to keep a link, so that field comes first. */
  startWithLink?: boolean;
  onClose: () => void;
  onSaved?: (thoughtId?: string) => void;
}

export const ShareCaptureScreen: React.FC<ShareCaptureScreenProps> = ({
  initialShare,
  defaultSpaceId,
  isOffline,
  standalone = false,
  startWithLink = false,
  onClose,
  onSaved,
}) => {
  const { state, addThought, addTodo, updateThought, addThoughtFollowUp, fetchLinkPreview, addCanvasItem, uploadMoodboardImage } = useWorkspace();
  const tr = useT();

  const savedDraft = useMemo(() => (initialShare ? null : readCaptureDraft()), [initialShare]);

  const [invalidUrl, setInvalidUrl] = useState(false);
  const [url, setUrl] = useState(initialShare?.url ?? savedDraft?.url ?? '');
  const [body, setBody] = useState(
    initialShare?.extraText && !initialShare.url ? initialShare.extraText : savedDraft?.body ?? ''
  );
  const [spaceId, setSpaceId] = useState(
    savedDraft?.spaceId && state.spaces.some((s) => s.id === savedDraft.spaceId)
      ? savedDraft.spaceId
      : defaultSpaceId || state.spaces[0]?.id || ''
  );
  const [selectedTags, setSelectedTags] = useState<string[]>(savedDraft?.tags ?? []);
  const [fetchedTitle, setFetchedTitle] = useState<string>(initialShare?.title ?? '');
  const [fetchedAuthor, setFetchedAuthor] = useState<string>('');
  const [fetchedThumb, setFetchedThumb] = useState<string>('');
  const [fetchedDesc, setFetchedDesc] = useState<string>('');
  const [boardBusy, setBoardBusy] = useState(false);
  const [doneState, setDoneState] = useState<'idle' | 'saved' | 'offline'>('idle');
  const [keepWords, setKeepWords] = useState(false);
  const [linkOpen, setLinkOpen] = useState(startWithLink || Boolean(url));
  const textRef = useRef<HTMLTextAreaElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const boardPhotoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!spaceId && state.spaces[0]?.id) setSpaceId(state.spaces[0].id);
  }, [spaceId, state.spaces]);

  useEffect(() => {
    (startWithLink ? linkRef : textRef).current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const openLink = () => {
    flushSync(() => setLinkOpen(true));
    linkRef.current?.focus();
  };

  // Keep draft if the user leaves halfway
  useEffect(() => {
    if (doneState !== 'idle') return;
    saveCaptureDraft({ url, body, tags: selectedTags, spaceId });
  }, [url, body, selectedTags, spaceId, doneState]);

  // Background non-blocking preview lookup (thumbnails + titles for YouTube, TikTok, X, websites)
  useEffect(() => {
    const clean = url.trim();
    if (!clean || !/^https?:\/\//i.test(clean) || isOffline) return;
    let active = true;
    void fetchLinkPreview(clean).then((meta) => {
      if (!active) return;
      if (meta.title) setFetchedTitle(meta.title);
      if (meta.author) setFetchedAuthor(meta.author);
      if (meta.thumbnailUrl) setFetchedThumb(meta.thumbnailUrl);
      if (meta.description) setFetchedDesc(meta.description);
    });
    return () => {
      active = false;
    };
  }, [url, isOffline, fetchLinkPreview]);

  /** Lines that start with "[]" or "todo:" are tasks, unless they go with a link. */
  const tasks = useMemo(() => (url.trim() ? null : readTodoLines(body))?.map(({ line, note }) => ({ ...((!keepWords && readTask(line)) || { title: line }), note })) ?? null, [body, url, keepWords]);

  const sourceLabel = useMemo(() => {
    const clean = url.trim();
    if (!clean) return '';
    return classifySourceUrl(clean);
  }, [url]);

  // Duplicate link check against existing thoughts
  const duplicateThought = useMemo(() => {
    const norm = normalizeUrlForMatch(url);
    if (!norm) return null;
    return (
      (state.thoughts ?? []).find(
        (t) => t.sourceUrl && normalizeUrlForMatch(t.sourceUrl) === norm
      ) ?? null
    );
  }, [url, state.thoughts]);

  // Recent tags across spaces for 1-tap selection
  const recentTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const th of (state.thoughts ?? []).slice(0, 40)) {
      for (const tg of th.tags) {
        counts.set(tg, (counts.get(tg) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tag]) => tag);
  }, [state.thoughts]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const finishAndExit = (mode: 'saved' | 'offline', thoughtId?: string) => {
    clearPendingShare();
    clearCaptureDraft();
    setDoneState(mode);
    onSaved?.(thoughtId);
    window.setTimeout(() => {
      onClose();
    }, mode === 'offline' ? 1400 : 750);
  };

  const handleSave = (e?: React.FormEvent, forceSeparate = false) => {
    e?.preventDefault();
    const targetSpace = spaceId || state.spaces[0]?.id;
    const cleanBody = body.trim();
    const cleanUrl = readUrl(url) ?? '';
    if (url.trim() && !cleanUrl) { setInvalidUrl(true); return; }
    if (!cleanBody && !cleanUrl) return;

    if (tasks && targetSpace) {
      if (tasks.some((task) => task.dueTime)) askToRemind();
      for (const { title, dueDate, dueTime, repeat, note } of tasks) addTodo(targetSpace, title.slice(0, 240), 'medium', undefined, dueDate, { dueTime, repeat, note: note || undefined });
      finishAndExit(isOffline ? 'offline' : 'saved');
      return;
    }

    // Duplicate link -> add a line to existing thought unless user chose separate
    if (duplicateThought && !forceSeparate && cleanBody && !isOffline) {
      addThoughtFollowUp(duplicateThought.id, cleanBody);
      finishAndExit('saved', duplicateThought.id);
      return;
    }

    const sourceTitle = fetchedTitle || sourceLabel || undefined;
    const needsThought = !cleanBody && Boolean(cleanUrl);

    if (isOffline || !targetSpace) {
      queueOfflineThought({
        id: `offline-${Date.now().toString(36)}`,
        spaceId: targetSpace || 'default',
        body: cleanBody,
        sourceUrl: cleanUrl || undefined,
        sourceTitle,
        tags: selectedTags,
        needsThought,
        createdAt: Date.now(),
      });
      finishAndExit('offline');
      return;
    }

    const isXLink = Boolean(cleanUrl && /https?:\/\/(?:www\.|m\.)?(?:x|twitter)\.com\//i.test(cleanUrl));
    const created = addThought(targetSpace, {
      body: cleanBody,
      passage: isXLink && fetchedDesc ? fetchedDesc : undefined,
      sourceUrl: cleanUrl || undefined,
      sourceTitle,
      sourceAuthor: fetchedAuthor || undefined,
      sourceThumbnailUrl: fetchedThumb || undefined,
      sourceMeta: isXLink ? undefined : fetchedDesc || undefined,
      tags: selectedTags,
      needsThought,
    });
    // If saved before background preview finished, backfill real title/author/thumbnail automatically.
    if (cleanUrl && !isOffline && (!fetchedTitle || (!fetchedThumb && !fetchedAuthor))) {
      void fetchLinkPreview(cleanUrl).then((meta) => {
        if (!meta.title && !meta.thumbnailUrl && !meta.author && !meta.description) return;
        updateThought({
          ...created,
          sourceTitle: meta.title || created.sourceTitle,
          sourceAuthor: meta.author || created.sourceAuthor,
          sourceThumbnailUrl: meta.thumbnailUrl || created.sourceThumbnailUrl,
          passage: isXLink && meta.description && !created.passage ? meta.description : created.passage,
          sourceMeta: (!isXLink && meta.description) || created.sourceMeta,
        });
      });
    }
    finishAndExit('saved', created.id);
  };

  const spaceName = state.spaces.find((s) => s.id === spaceId)?.name;
  return (
    <StudioDialog
      onCancel={() => { clearPendingShare(); onClose(); }}
      className={`capture-overlay ${standalone ? 'is-standalone' : ''}`}
      aria-label={tr('capture.title')}
      // What was typed is kept as a draft, so a slip costs nothing.
      onClick={(e) => { if (e.target === e.currentTarget && !standalone && doneState === 'idle') { clearPendingShare(); onClose(); } }}
    >
      <div className="capture-card">
        <header className="capture-card__head">
          <span className="capture-card__eyebrow">{tr('capture.title')}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label={tr('common.close')}
            onClick={() => {
              clearPendingShare();
              onClose();
            }}
          >
            <X size={20} />
          </button>
        </header>

        {doneState !== 'idle' ? (
          <div className="capture-done">
            <BearPrompt
              mood="happy"
              size={56}
              line={doneState === 'offline' ? tr('capture.offlineSaved') : tr('bear.saved')}
            />
            <div className="capture-done__check">
              <Check size={16} />
              <span>{doneState === 'offline' ? tr('common.offline') : tr('thoughts.savedStatus')}</span>
            </div>
          </div>
        ) : (
          <form noValidate className="capture-form" onSubmit={(e) => handleSave(e)}>
            {initialShare && <BearPrompt mood="curious" size={46} line={tr('bear.afterShare')} />}
            {/* Main thought box — auto-focused */}
            <textarea
              ref={textRef}
              className="capture-textarea"
              rows={3}
              maxLength={50000}
              placeholder={tr('thoughts.bodyPlaceholder')}
              aria-label={tr('thoughts.bodyPlaceholder')}
              value={body}
              onChange={(e) => { setBody(e.target.value); if (!e.target.value.trim()) setKeepWords(false); }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSave();
                }
              }}
            />

            {tasks?.length === 1 && <TaskGuessLine guess={tasks[0].dueDate ? tasks[0] : null} onKeepWords={() => setKeepWords(true)} />}

            {/* Source chip & visual thumbnail preview when shared or pasted */}
            {url.trim() && readUrl(url) ? (
              <LinkPreviewCard
                url={readUrl(url)!}
                title={fetchedTitle || undefined}
                author={fetchedAuthor || undefined}
                thumbnailUrl={fetchedThumb || undefined}
                compact
                allowEmbed
              />
            ) : sourceLabel ? (
              <div className="capture-source-pill">
                <Link2 size={14} />
                <strong>{sourceLabel}</strong>
                {fetchedTitle && fetchedTitle !== sourceLabel && (
                  <span className="capture-source-pill__title">· {fetchedTitle}</span>
                )}
              </div>
            ) : null}

            {linkOpen && <input
              ref={linkRef}
              type="url"
              autoComplete="off"
              aria-invalid={invalidUrl}
              aria-describedby={invalidUrl ? 'capture-url-error' : undefined}
              inputMode="url"
              className="field-input capture-link-input"
              placeholder={tr('capture.linkPlaceholder')}
              aria-label={tr('capture.linkPlaceholder')}
              value={url}
              onChange={(e) => {
                setInvalidUrl(false);
                setUrl(e.target.value);
                setFetchedTitle('');
                setFetchedAuthor('');
                setFetchedThumb('');
                setFetchedDesc('');
              }}
            />}

            {invalidUrl && <p id="capture-url-error" className="field-error" role="alert">{tr('capture.invalidLink')}</p>}

            {/* Duplicate link notice */}
            {duplicateThought && (
              <div className="capture-duplicate-box">
                <p className="capture-duplicate-box__hint">{tr('capture.duplicateNotice')}</p>
                <p className="capture-duplicate-box__old">“{thoughtHeadline(duplicateThought)}”</p>
              </div>
            )}

            <div className="capture-more">
              {!linkOpen && (
                <button type="button" className="btn btn--secondary btn--sm" onClick={openLink}>
                  <Link2 size={14} aria-hidden="true" /><span>{tr('capture.addLink')}</span>
                </button>
              )}
              <VoiceCaptureButton
                onTranscript={(spoken) =>
                  setBody((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
                }
              />
              {!isOffline && (
                <>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={boardBusy}
                    onClick={() => boardPhotoRef.current?.click()}
                  >
                    <ImagePlus size={14} />
                    <span>{boardBusy ? tr('thoughts.savingStatus') : tr('capture.photoToBoard')}</span>
                  </button>
                  <input
                    ref={boardPhotoRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const targetSpace = spaceId || state.spaces[0]?.id;
                      if (!targetSpace) return;
                      setBoardBusy(true);
                      try {
                        const up = await uploadMoodboardImage(file);
                        addCanvasItem({
                          spaceId: targetSpace,
                          kind: 'image',
                          x: 60,
                          y: 60,
                          width: 280,
                          height: Math.min(420, Math.max(210, Math.round((280 * up.height) / Math.max(1, up.width)) + 64)),
                          tone: 'paper',
                          title: '',
                          content: body.trim(),
                          imageUrl: up.imageUrl,
                          storageId: up.storageId,
                          originalSizeBytes: up.originalSizeBytes,
                          fileName: up.fileName,
                          tags: selectedTags,
                        });
                        finishAndExit('saved');
                      } finally {
                        setBoardBusy(false);
                      }
                    }}
                  />
                </>
              )}
            </div>

            {/* Optional 1-tap recent tags & space picker */}
            {recentTags.length > 0 && (
              <div className="capture-tags" aria-label={tr('capture.recentTags')}>
                {recentTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-pill ${selectedTags.includes(tag) ? 'is-active' : ''}`}
                    aria-pressed={selectedTags.includes(tag)}
                    onClick={() => toggleTag(tag)}
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}

            <div className="capture-footer">
              {state.spaces.length > 1 && (
                <StudioSelect
                  className="field-select capture-space-select"
                  aria-label={tr('capture.spaceLabel')}
                  value={spaceId}
                  onChange={setSpaceId}
                  options={state.spaces.map(s => ({ value: s.id, label: s.name }))}
                />
              )}

              {isOffline && (
                <span className="capture-offline-chip">
                  <WifiOff size={13} />
                  {tr('common.offline')}
                </span>
              )}

              <div className="capture-footer__btns">
                {duplicateThought && body.trim() ? (
                  <>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => handleSave(undefined, true)}
                    >
                      {tr('capture.saveAsNew')}
                    </button>
                    <button type="submit" className="btn btn--primary">
                      <Send size={15} />
                      <span>{tr('capture.addToExisting')}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={!body.trim() && !url.trim()}
                  >
                    <Send size={15} />
                    <span>{tr(tasks ? 'tasks.save' : 'common.save')}</span>
                  </button>
                )}
              </div>
            </div>
            {!isOffline && spaceName && <p className="muted-hint capture-where">{tr(tasks ? 'capture.toTasks' : 'capture.toThoughts', { space: spaceName })}</p>}
          </form>
        )}
      </div>
    </StudioDialog>
  );
};
