import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Eye, Pencil, SkipForward, Trash2, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { EntityKind, ShowToast } from '../types/workspace';
import { pluralKey, useT } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import { useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { BearAvatar } from './BearMascot';
import { StudioDialog } from './StudioDialog';

const qGetRecallSession = makeFunctionReference<'query'>('recall:getRecallSession');
const mGrade = makeFunctionReference<'mutation'>('recall:gradeRecallCard');
const mSkip = makeFunctionReference<'mutation'>('recall:skipRecallCard');
const mEdit = makeFunctionReference<'mutation'>('recall:editRecallCard');
const mDelete = makeFunctionReference<'mutation'>('recall:deleteRecallCard');

type Grade = 'forgot' | 'hard' | 'good';

interface RecallSessionCard {
  id: string;
  question: string;
  answer: string;
  language: 'en' | 'id';
  spaceId: string;
  spaceName: string;
  sourceType: 'thought' | 'canvas_item';
  sourceId: string;
  sourceLabel: string;
}

interface RecallSessionData {
  cards: RecallSessionCard[];
  reviewedToday: number;
  dailyCap: number;
}

type GradeResult = { ok: true; duplicate: boolean; dueDay: string } | { ok: false; reason: 'not_due' | 'daily_cap' };

const GRADES: Array<{ grade: Grade; key: '1' | '2' | '3'; label: 'recall.gradeForgot' | 'recall.gradeHard' | 'recall.gradeGood' }> = [
  { grade: 'forgot', key: '1', label: 'recall.gradeForgot' },
  { grade: 'hard', key: '2', label: 'recall.gradeHard' },
  { grade: 'good', key: '3', label: 'recall.gradeGood' },
];

interface RecallReviewProps {
  filter?: { spaceId?: string; topic?: string; sourceId?: string };
  sessionToken: string;
  today: string;
  onClose: () => void;
  onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void;
  onToast: ShowToast;
}

export const RecallReview: React.FC<RecallReviewProps> = ({ sessionToken, today, filter, onClose, onOpenItem, onToast }) => {
  const tr = useT();
  const { data, error, refetch } = useResilientQuery<RecallSessionData>(
    qGetRecallSession,
    'recall:getRecallSession',
    { sessionToken, today, ...filter }
  );
  const gradeMut = useResilientMutation<GradeResult>(mGrade, 'recall:gradeRecallCard');
  const skipMut = useResilientMutation(mSkip, 'recall:skipRecallCard');
  const editMut = useResilientMutation(mEdit, 'recall:editRecallCard');
  const deleteMut = useResilientMutation(mDelete, 'recall:deleteRecallCard');

  // The session is a snapshot: grading moves cards out of "due", but the list on screen stays put.
  const [cards, setCards] = useState<RecallSessionCard[] | null>(null);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<'question' | 'answer' | 'editing' | 'summary'>('question');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tally, setTally] = useState({ good: 0, hard: 0, forgot: 0, skipped: 0 });
  const [draftQ, setDraftQ] = useState('');
  const [draftA, setDraftA] = useState('');

  const showBtnRef = useRef<HTMLButtonElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (cards === null && data) setCards(data.cards);
  }, [cards, data]);

  const total = cards?.length ?? 0;
  const card = cards && index < cards.length ? cards[index] : null;

  // Keep focus where the next action is.
  useEffect(() => {
    if (phase === 'question') showBtnRef.current?.focus({ preventScroll: true });
    if (phase === 'answer') answerRef.current?.focus({ preventScroll: true });
    if (phase === 'summary') doneRef.current?.focus({ preventScroll: true });
    if (phase === 'editing') editRef.current?.focus({ preventScroll: true });
  }, [phase, index, cards === null]);

  const advance = () => {
    setNotice(null);
    if (!cards || index + 1 >= cards.length) {
      setPhase('summary');
    } else {
      setIndex((i) => i + 1);
      setPhase('question');
    }
  };

  const reveal = () => {
    if (phase === 'question' && card) setPhase('answer');
  };

  const grade = async (g: Grade) => {
    if (!card || busy || phase !== 'answer') return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await gradeMut({ sessionToken, cardId: card.id, grade: g, today });
      if (res && res.ok === false && res.reason === 'daily_cap') {
        setPhase('summary');
        return;
      }
      if (!res || res.ok) setTally((t) => ({ ...t, [g]: t[g] + 1 }));
      advance();
    } catch (err) {
      setNotice(friendlyError(err, tr('recall.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (!card || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await skipMut({ sessionToken, cardId: card.id, today });
      setTally((t) => ({ ...t, skipped: t.skipped + 1 }));
      advance();
    } catch (err) {
      setNotice(friendlyError(err, tr('recall.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = () => {
    if (!card) return;
    setDraftQ(card.question);
    setDraftA(card.answer);
    setNotice(null);
    setPhase('editing');
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!card || busy || !draftQ.trim() || !draftA.trim()) return;
    setBusy(true);
    try {
      await editMut({ sessionToken, cardId: card.id, question: draftQ, answer: draftA });
      const q = draftQ.replace(/\s+/g, ' ').trim();
      const a = draftA.replace(/\s+/g, ' ').trim();
      setCards((list) => (list ? list.map((c) => (c.id === card.id ? { ...c, question: q, answer: a } : c)) : list));
      setPhase('answer');
      setNotice(tr('recall.edited'));
    } catch (err) {
      setNotice(friendlyError(err, tr('recall.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!card || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteMut({ sessionToken, cardId: card.id });
      // Drop it from this session and show the next one in its place.
      const nextCards = (cards ?? []).filter((c) => c.id !== card.id);
      setCards(nextCards);
      if (index >= nextCards.length) setPhase('summary');
      else setPhase('question');
      onToast(tr('recall.deleted'));
    } catch (err) {
      setNotice(friendlyError(err, tr('recall.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const openSource = () => {
    if (!card) return;
    onClose();
    onOpenItem(card.sourceType === 'thought' ? 'thought' : 'canvas_item', card.sourceId, card.spaceId);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (phase === 'question' && (e.key === ' ' || e.key === 'Enter')) {
      // A focused button (e.g. Close) keeps its own Space/Enter behaviour.
      if (tag === 'BUTTON' && target !== showBtnRef.current) return;
      e.preventDefault();
      reveal();
      return;
    }
    if (phase === 'answer') {
      const match = GRADES.find((g) => g.key === e.key);
      if (match) {
        e.preventDefault();
        void grade(match.grade);
      }
    }
  };

  const reviewedCount = tally.good + tally.hard + tally.forgot;

  let content: React.ReactNode;
  if (cards === null) {
    content = (
      <div className="recall-state" role="status">
        <BearAvatar mood="digging" size={48} />
        <p>{error ? tr('recall.loadFailed') : tr('recall.loading')}</p>
        {error && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => void refetch()}>
            {tr('load.retryNow')}
          </button>
        )}
      </div>
    );
  } else if (phase === 'summary' || !card) {
    content = (
      <div className="recall-summary">
        <BearAvatar mood="happy" size={56} />
        <h2 className="recall-summary__title">{total === 0 ? tr('recall.emptySession') : tr('recall.summaryTitle')}</h2>
        {total > 0 && (
          <>
            <p className="recall-summary__line">
              {tr(pluralKey('recall.summaryLine', reviewedCount), { count: reviewedCount })}
            </p>
            <ul className="recall-summary__tally">
              <li className="is-good">{tr('recall.summaryGood', { count: tally.good })}</li>
              <li className="is-hard">{tr('recall.summaryHard', { count: tally.hard })}</li>
              <li className="is-forgot">{tr('recall.summaryForgot', { count: tally.forgot })}</li>
              {tally.skipped > 0 && <li>{tr('recall.summarySkipped', { count: tally.skipped })}</li>}
            </ul>
            {tally.forgot > 0 && <p className="muted-hint">{tr('recall.summaryForgotHint')}</p>}
          </>
        )}
        <button ref={doneRef} type="button" className="btn btn--primary" onClick={onClose}>
          {tr('recall.done')}
        </button>
      </div>
    );
  } else {
    content = (
      <div className="recall-step">
        <p className="recall-question" lang={card.language}>
          {card.question}
        </p>

        {phase === 'question' && (
          <div className="recall-reveal">
            <p className="muted-hint">{tr('recall.thinkFirst')}</p>
            <button ref={showBtnRef} type="button" className="btn btn--primary recall-reveal__btn" onClick={reveal}>
              <Eye size={16} />
              <span>{tr('recall.showAnswer')}</span>
            </button>
          </div>
        )}

        {phase === 'editing' && (
          <form className="recall-edit" onSubmit={saveEdit}>
            <label className="recall-edit__field">
              <span>{tr('recall.questionLabel')}</span>
              <textarea
                ref={editRef}
                className="field-input"
                rows={2}
                maxLength={240}
                value={draftQ}
                onChange={(e) => setDraftQ(e.target.value)}
              />
            </label>
            <label className="recall-edit__field">
              <span>{tr('recall.answerLabel')}</span>
              <textarea
                className="field-input"
                rows={2}
                maxLength={240}
                value={draftA}
                onChange={(e) => setDraftA(e.target.value)}
              />
            </label>
            <div className="recall-edit__actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !draftQ.trim() || !draftA.trim()}>
                {tr('common.save')}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPhase('answer')}>
                {tr('common.cancel')}
              </button>
            </div>
          </form>
        )}

        {phase === 'answer' && (
          <>
            <div
              ref={answerRef}
              className="recall-answer"
              tabIndex={-1}
              role="region"
              aria-label={tr('recall.answer')}
              aria-live="polite"
            >
              <span className="recall-answer__label">{tr('recall.answer')}</span>
              <p className="recall-answer__text" lang={card.language}>
                {card.answer}
              </p>
              <button
                type="button"
                className="recall-source"
                aria-label={tr('recall.openSourceAria', { label: card.sourceLabel || card.spaceName })}
                onClick={openSource}
              >
                <span className="recall-source__from">{tr('recall.fromNote')}</span>
                <span className="recall-source__label">{card.sourceLabel}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            </div>

            <fieldset className="recall-grades" disabled={busy}>
              <legend>{tr('recall.howWell')}</legend>
              {GRADES.map((g) => (
                <button
                  key={g.grade}
                  type="button"
                  className={`recall-grade recall-grade--${g.grade}`}
                  aria-label={tr('recall.gradeAria', { label: tr(g.label), key: g.key })}
                  aria-keyshortcuts={g.key}
                  onClick={() => void grade(g.grade)}
                >
                  <span className="recall-grade__key" aria-hidden="true">{g.key}</span>
                  <span>{tr(g.label)}</span>
                </button>
              ))}
            </fieldset>

            <div className="recall-manage">
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} aria-label={tr('recall.skipAria')} onClick={() => void skip()}>
                <SkipForward size={14} aria-hidden="true" />
                <span>{tr('recall.skip')}</span>
              </button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} aria-label={tr('recall.editAria')} onClick={startEdit}>
                <Pencil size={14} aria-hidden="true" />
                <span>{tr('recall.edit')}</span>
              </button>
              <button type="button" className="btn btn--ghost btn--sm recall-manage__delete" disabled={busy} aria-label={tr('recall.deleteAria')} onClick={() => void remove()}>
                <Trash2 size={14} aria-hidden="true" />
                <span>{tr('recall.delete')}</span>
              </button>
            </div>
          </>
        )}

        {notice && (
          <p className="recall-notice" role="status">
            {notice}
          </p>
        )}
      </div>
    );
  }

  const showProgress = cards !== null && card && phase !== 'summary';

  return (
    <StudioDialog
      className="recall-dialog"
      aria-label={tr('recall.dialogLabel')}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="recall-shell">
        <header className="recall-head">
          <div className="recall-head__title">
            <BearAvatar mood="curious" size={30} />
            <strong>{tr('recall.title')}</strong>
            {showProgress && card && (
              <span className="recall-head__space" title={card.spaceName}>
                {card.spaceName}
              </span>
            )}
          </div>
          <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        {showProgress && (
          <div className="recall-progress">
            <span aria-hidden="true">{tr('recall.progress', { current: index + 1, total })}</span>
            <span className="sr-only" aria-live="polite">
              {tr('recall.progressAria', { current: index + 1, total })}
            </span>
            <div
              className="recall-progress__bar"
              role="progressbar"
              aria-label={tr('recall.progressAria', { current: index + 1, total })}
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={index + 1}
            >
              <span style={{ width: `${((index + 1) / Math.max(1, total)) * 100}%` }} />
            </div>
          </div>
        )}

        <div className="recall-body">{content}</div>

        {showProgress && phase !== 'editing' && (
          <p className="recall-keys" aria-hidden="true">
            {tr('recall.keyboardHint')}
          </p>
        )}
      </div>
    </StudioDialog>
  );
};
