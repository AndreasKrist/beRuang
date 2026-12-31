import React, { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { EntityKind, ShowToast } from '../types/workspace';
import { pluralKey, useLanguage, useT } from '../i18n/translations';
import { dayKey } from '../utils/dueDates';
import { useResilientAction, useResilientQuery } from '../utils/useResilientConvex';
import { BearAvatar } from './BearMascot';
import { RecallReview } from './RecallReview';

const qGetRecallState = makeFunctionReference<'query'>('recall:getRecallState');
const aGenerateRecallCards = makeFunctionReference<'action'>('recall:generateRecallCards');

export interface RecallStateData {
  enabled: boolean;
  bearAiOn: boolean;
  studioOn: boolean;
  canGenerate: boolean;
  hasCards: boolean;
  dueCount: number;
  reviewedToday: number;
  dailyCap: number;
  nextDueDay: string | null;
}

const GEN_KEY = 'beruang:recall-gen-v1';

/** New questions are made at most once a day per device; the server has its own daily limit too. */
function claimDailyGeneration(today: string): boolean {
  try {
    if (localStorage.getItem(GEN_KEY) === today) return false;
    localStorage.setItem(GEN_KEY, today);
  } catch {
    // Storage blocked: the server-side daily limit still applies.
  }
  return true;
}

interface RecallCardProps {
  sessionToken: string;
  onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void;
  onToast: ShowToast;
}

export const RecallCard: React.FC<RecallCardProps> = ({ sessionToken, onOpenItem, onToast }) => {
  const tr = useT();
  const [lang] = useLanguage();
  const today = dayKey();
  const { data, refetch } = useResilientQuery<RecallStateData>(
    qGetRecallState,
    'recall:getRecallState',
    { sessionToken, today }
  );
  const generate = useResilientAction<{ ok: boolean; created: number }>(
    aGenerateRecallCards,
    'recall:generateRecallCards'
  );
  const [reviewOpen, setReviewOpen] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);

  const canGenerate = Boolean(data?.canGenerate);
  useEffect(() => {
    if (!canGenerate || !claimDailyGeneration(today)) return;
    let cancelled = false;
    generate({ sessionToken, language: lang, today })
      .then((res) => {
        if (!cancelled && res?.created > 0) void refetch();
      })
      .catch(() => {
        // Fail quietly: Recall simply shows what already exists.
      });
    return () => {
      cancelled = true;
    };
    // Run once per day when generation becomes possible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canGenerate, today, sessionToken]);

  const review = reviewOpen ? (
    <RecallReview
      sessionToken={sessionToken}
      today={today}
      onOpenItem={onOpenItem}
      onToast={onToast}
      onClose={() => {
        setReviewOpen(false);
        void refetch();
      }}
    />
  ) : null;

  // Hidden when switched off, or when there are no questions yet (nothing to show a new user).
  // An open review stays open even if the card hides underneath it (e.g. the last question was deleted).
  const visible = Boolean(data && data.enabled && (data.hasCards || data.dueCount > 0));
  if (!visible || !data) return <>{null}{review}</>;

  const due = data.dueCount;
  const capReached = due === 0 && data.reviewedToday >= data.dailyCap;

  return (
    <>
    <section className="home-section" aria-label={tr('recall.cardAria')}>
      <article className={`recall-card ${due > 0 ? 'has-due' : 'is-calm'}`}>
        <BearAvatar mood={due > 0 ? 'curious' : 'calm'} size={40} className="recall-card__bear" />
        <div className="recall-card__body">
          <div className="recall-card__head">
            <strong className="recall-card__title">{tr('recall.title')}</strong>
            {due > 0 && (
              <span className="recall-card__count">{tr(pluralKey('recall.dueCount', due), { count: due })}</span>
            )}
          </div>
          <p className="recall-card__line">
            {due > 0
              ? tr('recall.intro')
              : capReached
                ? tr('recall.capReached', { count: data.dailyCap })
                : tr('recall.caughtUp')}
          </p>
          {!data.bearAiOn && <p className="recall-card__hint">{tr('recall.needsAi')}</p>}
        </div>
        {due > 0 && (
          <button
            ref={startRef}
            type="button"
            className="btn btn--secondary btn--sm recall-card__start"
            aria-label={tr(pluralKey('recall.startAria', due), { count: due })}
            onClick={() => setReviewOpen(true)}
          >
            <Play size={14} />
            <span>{tr('recall.start')}</span>
          </button>
        )}
      </article>

    </section>
    {review}
    </>
  );
};
