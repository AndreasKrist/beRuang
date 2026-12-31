import { plainTitle } from '../utils/plainTitle';
import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Link2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import type { EntityKind, ShowToast, Thought, TodoItem } from '../types/workspace';
import { useLanguage, useT } from '../i18n/translations';
import { dayPrompt, nowPrompt, weekPrompt } from '../utils/claudePrompt';
import { dayKey, whenLabel } from '../utils/dueDates';
import { nextDay } from '../utils/repeat';
import {
  pickLatestThoughts,
  pickResurfacedThought,
  pickTodayTasks,
  pickWaitingThought,
} from '../utils/homeResurface';
import { notePreview } from '../utils/noteBlocks';
import { isThoughtNamed, thoughtHeadline, thoughtMatchesQuery } from '../utils/thoughtsMigration';
import { extractInlineTags, extractWikiLinkTitles, stripWikiBrackets } from '../utils/wikiLinks';
import { BearPrompt } from './BearMascot';
import { AiRecapCard } from './AiRecapCard';
import { RecallCard } from './RecallCard';
import { AskClaude, type ClaudeChoice } from './AskClaude';
import { DayPlanCard } from './DayPlanCard';
import { taskWhen, TaskGuessLine, useTaskText } from './TaskText';
import { askToRemind } from '../utils/reminders';

interface HomeViewProps {
  /** Where new tasks go: the space that was open last. */
  spaceId: string;
  onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void;
  onQuickCapture: () => void;
  onOpenClaudeSettings: () => void;
  onToast: ShowToast;
}

const CLAUDE: ClaudeChoice[] = [{ label: 'claude.ask.day', prompt: dayPrompt }, { label: 'claude.ask.now', prompt: nowPrompt }, { label: 'claude.ask.week', prompt: weekPrompt }];

const HOME_PICK_KEY = 'beruang:home-pick-v1';

function readDailyPick(todayStr: string): string | null {
  try {
    const raw = localStorage.getItem(HOME_PICK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { day?: string; id?: string };
    return parsed.day === todayStr && parsed.id ? parsed.id : null;
  } catch {
    return null;
  }
}

function saveDailyPick(todayStr: string, id: string): void {
  try {
    localStorage.setItem(HOME_PICK_KEY, JSON.stringify({ day: todayStr, id }));
  } catch {
    // ignore
  }
}

export const HomeView: React.FC<HomeViewProps> = ({
  spaceId,
  onOpenItem,
  onQuickCapture,
  onOpenClaudeSettings,
  onToast,
}) => {
  const line = useTaskText();
  const {
    state,
    syncMode,
    auth,
    addThought,
    updateThought,
    addThoughtFollowUp,
    addConnection,
    addTodo,
    updateTodo,
  } = useWorkspace();
  const tr = useT();
  const [lang] = useLanguage();
  const dateLocale = lang === 'id' ? 'id-ID' : 'en-US';

  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [pinnedId, setPinnedId] = useState<string | null>(() => readDailyPick(todayStr));

  // Inline "Add a line" state
  const [addingLine, setAddingLine] = useState(false);
  const [lineDraft, setLineDraft] = useState('');

  // Inline "Connect" modal state
  const [connecting, setConnecting] = useState(false);
  const [connectQuery, setConnectQuery] = useState('');
  const [connectReason, setConnectReason] = useState('');
  const [connectTargetId, setConnectTargetId] = useState<string | null>(null);

  // Waiting-for-thought inline answer
  const [waitingDraft, setWaitingDraft] = useState('');

  const allThoughts = state.thoughts ?? [];

  const heroThought = useMemo<Thought | null>(() => {
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    if (pinnedId && !excludedIds.includes(pinnedId)) {
      const match = allThoughts.find(
        (t) =>
          t.id === pinnedId &&
          !t.isFromSharedSpace &&
          now - t.createdAt >= DAY_MS &&
          (t.body.trim().length >= 3 || (t.title?.trim().length ?? 0) >= 3)
      );
      if (match) return match;
    }
    const picked = pickResurfacedThought(allThoughts, state.connections, {
      now,
      dayKeyStr: todayStr,
      excludeIds: excludedIds,
    });
    if (picked) {
      saveDailyPick(todayStr, picked.id);
    }
    return picked;
  }, [allThoughts, state.connections, pinnedId, excludedIds, todayStr]);

  // A thought saved today is too fresh to dig up, but the place is not empty either.
  const hasOwnThoughts = allThoughts.some((t) => !t.isFromSharedSpace);
  const waitingThought = useMemo(() => pickWaitingThought(allThoughts), [allThoughts]);
  const todayTasks = useMemo(() => pickTodayTasks(state.todos), [state.todos]);
  const latestThoughts = useMemo(
    () => pickLatestThoughts(allThoughts, heroThought?.id, 3),
    [allThoughts, heroThought?.id]
  );

  const spaceName = (spaceId: string) =>
    state.spaces.find((s) => s.id === spaceId)?.name ?? '';

  const handleAnotherOne = () => {
    if (!heroThought) return;
    const nextExcluded = [...excludedIds, heroThought.id];
    const next = pickResurfacedThought(allThoughts, state.connections, {
      dayKeyStr: todayStr,
      excludeIds: nextExcluded,
    });
    if (!next) {
      // Cycled through all thoughts; start fresh excluding only current
      const fresh = pickResurfacedThought(allThoughts, state.connections, {
        dayKeyStr: todayStr,
        excludeIds: [heroThought.id],
      });
      setExcludedIds(fresh ? [heroThought.id] : []);
      if (fresh) {
        setPinnedId(fresh.id);
        saveDailyPick(todayStr, fresh.id);
      }
    } else {
      setExcludedIds(nextExcluded);
      setPinnedId(next.id);
      saveDailyPick(todayStr, next.id);
    }
    setAddingLine(false);
    setConnecting(false);
  };

  const handleSaveLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!heroThought || !lineDraft.trim()) return;
    addThoughtFollowUp(heroThought.id, lineDraft.trim());
    setLineDraft('');
    setAddingLine(false);
    onToast(tr('bear.saved'));
  };

  const connectCandidates = useMemo(() => {
    if (!heroThought) return [];
    return allThoughts
      .filter((t) => t.id !== heroThought.id && thoughtMatchesQuery(t, connectQuery))
      .slice(0, 10);
  }, [allThoughts, heroThought, connectQuery]);

  const handleConnectConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!heroThought || !connectTargetId) return;
    addConnection(
      heroThought.spaceId,
      heroThought.id,
      'thought',
      connectTargetId,
      'thought',
      connectReason.trim() || 'linked'
    );
    setConnecting(false);
    setConnectQuery('');
    setConnectReason('');
    setConnectTargetId(null);
    onToast(tr('home.connectedToast'));
  };

  const handleAnswerWaiting = (e: React.FormEvent) => {
    e.preventDefault();
    if (!waitingThought || !waitingDraft.trim()) return;
    const clean = waitingDraft.trim();
    const inlineTags = extractInlineTags(clean);
    const mergedTags = Array.from(new Set([...waitingThought.tags, ...inlineTags])).slice(0, 20);
    updateThought({
      ...waitingThought,
      body: clean,
      tags: mergedTags,
      needsThought: false,
    });
    for (const title of extractWikiLinkTitles(clean)) {
      const needle = title.toLowerCase();
      let target = allThoughts.find(
        (t) =>
          t.id !== waitingThought.id &&
          isThoughtNamed(t, needle)
      );
      if (!target) {
        target = addThought(waitingThought.spaceId, { title, body: '' });
      }
      addConnection(waitingThought.spaceId, waitingThought.id, 'thought', target.id, 'thought', 'linked');
    }
    setWaitingDraft('');
    onToast(tr('bear.saved'));
  };

  /** Ticks a task, or opens it again. */
  const tick = (todo: TodoItem) => {
    updateTodo({ ...todo, done: !todo.done });
    if (todo.done) return;
    onToast(todo.repeat
      ? tr('toast.doneRepeats', { when: whenLabel({ dueDate: nextDay(todo.repeat, todo.dueDate, dayKey()), dueTime: todo.dueTime }, lang) })
      : tr('toast.done'), () => updateTodo({ ...todo, done: false }));
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!line.text.trim()) return;
    const { title, dueDate, dueTime, repeat } = line.task;
    if (dueTime) askToRemind();
    // This list is about today, so that is when a task without a day is due.
    const day = dueDate ?? dayKey();
    addTodo(spaceId, title, 'medium', undefined, day, { dueTime, repeat });
    line.clear();
    if (day > dayKey()) onToast(tr('toast.taskAddedWhen', { when: taskWhen({ dueDate: day, dueTime, repeat }, lang) }));
  };

  return (
    <section className="home-layout" aria-label={tr('home.greeting')}>
      <div className="home-container">
        {/* The plan made with Claude, on the day it is for */}
        {syncMode === 'convex' && auth.sessionToken && auth.user?.hasClaude && (
          <DayPlanCard sessionToken={auth.sessionToken} onOpenItem={onOpenItem} onTick={tick} onToast={onToast} />
        )}

        {/* 1. Today's tasks, with a line to add one */}
        <section className="home-section" aria-label={tr('home.todayTasks')}>
            <header className="home-section__head">
              <h2 className="home-section__title">{tr('home.todayTasks')}</h2>
              <AskClaude choices={CLAUDE} onToast={onToast} onOpenSettings={onOpenClaudeSettings} />
            </header>
            {todayTasks.length === 0 && <p className="muted-hint">{tr('home.noTasks')}</p>}
            <ul className="home-task-list">
              {todayTasks.map((todo) => (
                <li key={todo.id} className="home-task-row">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={todo.done}
                    className="todo-check"
                    aria-label={plainTitle(todo.title)}
                    onClick={() => tick(todo)}
                  >
                    {todo.done && <Check size={14} strokeWidth={3} />}
                  </button>
                  <button
                    type="button"
                    className="home-task-row__text"
                    onClick={() => onOpenItem('todo', todo.id, todo.spaceId)}
                  >
                    <span>{plainTitle(todo.title)}</span>
                    <small>
                      {whenLabel(todo, lang)}
                      {state.spaces.length > 1 ? ` · ${spaceName(todo.spaceId)}` : ''}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            <form className="home-inline-form home-add-task" onSubmit={handleAddTask}>
              <input type="text" autoComplete="off" className="field-input" maxLength={240} enterKeyHint="done"
                placeholder={tr('home.addTask')} aria-label={tr('home.addTask')} value={line.text} onChange={(e) => line.setText(e.target.value)} />
              <button type="submit" className="btn btn--secondary btn--sm" disabled={!line.text.trim()}><Plus size={15} /><span>{tr('tasks.add')}</span></button>
            </form>
            <TaskGuessLine guess={line.guess} onKeepWords={line.keepWords} />
        </section>

        {/* 2. The Bear brings ONE old thought */}
        <article className="home-hero-card">
          {heroThought ? (
            <>
              <BearPrompt mood="digging" size={44} line={tr('bear.oldThought')} className="home-hero-bear" />

              <div className="home-hero-thought">
                {heroThought.title?.trim() && (
                  <h2 className="home-hero-thought__title">{plainTitle(heroThought.title)}</h2>
                )}
                <p className="home-hero-thought__words">
                  {stripWikiBrackets(notePreview(heroThought.body).text || heroThought.body)}
                </p>

                {heroThought.passage && (
                  <blockquote className="home-hero-thought__passage">
                    “{heroThought.passage}”
                  </blockquote>
                )}

                {heroThought.followUps && heroThought.followUps.length > 0 && (
                  <ul className="home-hero-followups">
                    {heroThought.followUps.slice(-2).map((fu) => (
                      <li key={fu.id}>
                        <span>
                          {new Date(fu.createdAt).toLocaleDateString(dateLocale, {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                        {stripWikiBrackets(fu.text)}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="home-hero-meta">
                  {(() => {
                    const heroTitle = (heroThought.title?.trim() || '').toLowerCase();
                    const heroPassage = (heroThought.passage?.trim() || '').toLowerCase();
                    const srcTitleLow = (heroThought.sourceTitle?.trim() || '').toLowerCase();
                    const showSrcTitle =
                      Boolean(srcTitleLow) &&
                      srcTitleLow !== heroTitle &&
                      !heroTitle.includes(srcTitleLow) &&
                      !srcTitleLow.includes(heroTitle) &&
                      (!heroPassage || (!heroPassage.includes(srcTitleLow) && !srcTitleLow.includes(heroPassage)));
                    const srcLine = [heroThought.sourceAuthor, showSrcTitle ? heroThought.sourceTitle : '']
                      .filter(Boolean)
                      .join(' · ');
                    return srcLine ? <span className="home-hero-source">{srcLine}</span> : null;
                  })()}
                  <button
                    type="button"
                    className="home-space-chip"
                    onClick={() => onOpenItem('thought', heroThought.id, heroThought.spaceId)}
                  >
                    <span>{spaceName(heroThought.spaceId)}</span>
                    <ArrowUpRight size={13} />
                  </button>
                </div>
              </div>

              <div className="home-hero-actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  aria-expanded={addingLine}
                  onClick={() => {
                    setAddingLine((v) => !v);
                    setConnecting(false);
                  }}
                >
                  <MessageSquarePlus size={15} />
                  <span>{tr('home.addLine')}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  aria-expanded={connecting}
                  onClick={() => {
                    setConnecting((v) => !v);
                    setAddingLine(false);
                  }}
                >
                  <Link2 size={15} />
                  <span>{tr('home.connect')}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={handleAnotherOne}
                  disabled={allThoughts.filter((t) => t.body.trim().length >= 3).length < 2}
                >
                  <RefreshCw size={14} />
                  <span>{tr('home.anotherOne')}</span>
                </button>
              </div>

              {addingLine && (
                <form className="home-inline-form" onSubmit={handleSaveLine}>
                  <input
                    type="text"
                    autoComplete="off"
                    className="field-input"
                    autoFocus
                    placeholder={tr('thoughts.addLinePlaceholder')}
                    value={lineDraft}
                    onChange={(e) => setLineDraft(e.target.value)}
                  />
                  <button type="submit" className="btn btn--primary btn--sm" disabled={!lineDraft.trim()}>
                    <Send size={14} />
                    <span>{tr('common.save')}</span>
                  </button>
                </form>
              )}

              {connecting && (
                <form className="home-connect-panel" onSubmit={handleConnectConfirm}>
                  <div className="home-connect-panel__head">
                    <strong>{tr('home.connectTitle')}</strong>
                    <button type="button" className="icon-btn" onClick={() => setConnecting(false)} aria-label={tr('common.close')}>
                      <X size={16} />
                    </button>
                  </div>
                  <div className="search-box">
                    <Search size={14} />
                    <input
                      type="search"
                      autoComplete="off"
                      autoFocus
                      placeholder={tr('home.connectSearch')}
                      value={connectQuery}
                      onChange={(e) => setConnectQuery(e.target.value)}
                    />
                  </div>
                  <div className="home-connect-list">
                    {connectCandidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        className={`home-connect-option ${connectTargetId === cand.id ? 'is-selected' : ''}`}
                        onClick={() => setConnectTargetId(cand.id)}
                      >
                        <span>{thoughtHeadline(cand)}</span>
                        <small>{spaceName(cand.spaceId)}</small>
                      </button>
                    ))}
                  </div>
                  {connectTargetId && (
                    <div className="home-inline-form">
                      <input
                        type="text"
                        autoComplete="off"
                        className="field-input"
                        placeholder={tr('home.connectWhy')}
                        value={connectReason}
                        onChange={(e) => setConnectReason(e.target.value)}
                      />
                      <button type="submit" className="btn btn--primary btn--sm">
                        <Link2 size={14} />
                        <span>{tr('home.connectConfirm')}</span>
                      </button>
                    </div>
                  )}
                </form>
              )}
            </>
          ) : (
            <BearPrompt mood="curious" size={50} line={tr(hasOwnThoughts ? 'bear.freshHome' : 'bear.emptyHome')}>
              <button type="button" className="btn btn--secondary btn--sm" onClick={onQuickCapture} style={{ alignSelf: 'flex-start', marginTop: 6 }}>
                <Plus size={15} />
                <span>{tr('home.writeFirst')}</span>
              </button>
            </BearPrompt>
          )}
        </article>

        {/* Optional: ONE gentle "waiting for your thought" prompt (never a counter or pile) */}
        {waitingThought && (
          <article className="home-waiting-card">
            <BearPrompt mood="curious" size={36} line={tr('bear.waitingThought')} />
            <div className="home-waiting-source">
              <strong>{waitingThought.sourceTitle || waitingThought.sourceUrl}</strong>
            </div>
            <form className="home-inline-form" onSubmit={handleAnswerWaiting}>
              <input
                type="text"
                autoComplete="off"
                className="field-input"
                placeholder={tr('thoughts.bodyPlaceholder')}
                value={waitingDraft}
                onChange={(e) => setWaitingDraft(e.target.value)}
              />
              <button type="submit" className="btn btn--secondary btn--sm" disabled={!waitingDraft.trim()}>
                {tr('common.save')}
              </button>
            </form>
          </article>
        )}

        {/* 1.4 Recall: a few questions a day from the user's own notes (hidden until there are any) */}
        {syncMode === 'convex' && auth.sessionToken && (
          <RecallCard sessionToken={auth.sessionToken} onOpenItem={onOpenItem} onToast={onToast} />
        )}

        {/* 1.5 Optional Weekly AI Recap (only visible when switched ON) */}
        {syncMode === 'convex' && auth.sessionToken && (
          <AiRecapCard
            sessionToken={auth.sessionToken}
            thoughts={allThoughts}
            onOpenItem={onOpenItem}
            onToast={onToast}
          />
        )}

        {/* 3. Latest thoughts (last 3, user's words first, no wall of links) */}
        {latestThoughts.length > 0 && (
          <section className="home-section" aria-label={tr('home.latestThoughts')}>
            <h2 className="home-section__title">{tr('home.latestThoughts')}</h2>
            <div className="home-latest-list">
              {latestThoughts.map((th) => {
                const head = thoughtHeadline(th);
                const srcLow = (th.sourceTitle?.trim() || '').toLowerCase();
                const passLow = (th.passage?.trim() || '').toLowerCase();
                const showSrcTitle =
                  th.sourceTitle &&
                  srcLow !== head.trim().toLowerCase() &&
                  (!passLow || !passLow.includes(srcLow));
                const srcPart = showSrcTitle ? th.sourceTitle : th.sourceAuthor || '';
                return (
                <button
                  key={th.id}
                  type="button"
                  className="home-latest-card"
                  onClick={() => onOpenItem('thought', th.id, th.spaceId)}
                >
                  <strong className="home-latest-card__words">{head}</strong>
                  <span className="home-latest-card__meta">
                    {[srcPart, spaceName(th.spaceId)].filter(Boolean).join(' · ')}
                  </span>
                </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </section>
  );
};
