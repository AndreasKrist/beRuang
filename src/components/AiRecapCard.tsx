import React, { useState } from 'react';
import { ArrowUpRight, Link2, RefreshCw, Sparkles, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import type { EntityKind, ShowToast, Thought } from '../types/workspace';
import { useLanguage, useT } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { useResilientAction, useResilientMutation, useResilientQuery } from '../utils/useResilientConvex';
import { formatIsoWeekBadge, stripInternalIdsFromText } from '../../convex/aiRecapHelpers';

const qGetAiRecapState = makeFunctionReference<'query'>('aiRecap:getAiRecapState');
const aGenerateWeeklyRecap = makeFunctionReference<'action'>('aiRecap:generateWeeklyRecap');
const mRespondToSuggestion = makeFunctionReference<'mutation'>('aiRecap:respondToSuggestion');

interface AiRecapStateData {
  globalEnabled: boolean;
  features?: { recap: boolean; find: boolean; chat: boolean };
  userEnabled: boolean;
  latestRecap: {
    id: string;
    weekKey: string;
    summary: string;
    bullets: Array<{ text: string; thoughtId: string }>;
    suggestions: Array<{
      id: string;
      fromId: string;
      toId: string;
      reason: string;
      status: 'pending' | 'connected' | 'dismissed';
    }>;
    createdAt: number;
  } | null;
}

interface AiRecapCardProps {
  sessionToken: string;
  thoughts: Thought[];
  onOpenItem: (kind: EntityKind, id: string, spaceId?: string) => void;
  onToast: ShowToast;
}

export const AiRecapCard: React.FC<AiRecapCardProps> = ({
  sessionToken,
  thoughts,
  onOpenItem,
  onToast,
}) => {
  const [lang] = useLanguage();
  const tr = useT();
  const { data, refetch } = useResilientQuery<AiRecapStateData>(
    qGetAiRecapState,
    'aiRecap:getAiRecapState',
    sessionToken ? { sessionToken, language: lang } : 'skip'
  );
  const generateAct = useResilientAction<{ ok: boolean; message?: string }>(
    aGenerateWeeklyRecap,
    'aiRecap:generateWeeklyRecap'
  );
  const respondMut = useResilientMutation(mRespondToSuggestion, 'aiRecap:respondToSuggestion');
  const [busy, setBusy] = useState(false);

  // Stay completely invisible when AI or Weekly Recap is turned off.
  if (!data || !data.globalEnabled || !(data.features?.recap ?? true) || !data.userEnabled) return null;

  const recap = data.latestRecap;
  const pendingSuggestions = (recap?.suggestions ?? []).filter((s) => s.status === 'pending');

  const findThought = (id: string) => thoughts.find((t) => t.id === id);

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const res = await generateAct({ sessionToken, language: lang });
      if (!res.ok && res.message) {
        onToast(res.message);
      } else {
        await refetch();
        onToast(lang === 'id' ? 'Ringkasan mingguan siap!' : 'Weekly recap updated!');
      }
    } catch (err) {
      onToast(friendlyError(err, lang === 'id' ? 'Belum bisa membuat ringkasan sekarang.' : 'Could not generate recap right now.'));
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (suggestionId: string, decision: 'connect' | 'dismiss') => {
    if (!recap) return;
    try {
      await respondMut({ sessionToken, recapId: recap.id, suggestionId, decision });
      await refetch();
      if (decision === 'connect') {
        onToast(lang === 'id' ? 'Tersambung! Bisa dilihat di Peta.' : 'Connected! You can see it on the Map.');
      }
    } catch (err) {
      onToast(friendlyError(err));
    }
  };

  return (
    <section className="home-section" aria-label={tr('aria.weeklyRecap')}>
      <div className="ai-recap-card">
        <header className="ai-recap-card__head">
          <div className="ai-recap-card__title">
            <Sparkles size={16} />
            <strong>{lang === 'id' ? 'Ringkasan minggu ini' : 'This week’s recap'}</strong>
            {recap && <span className="ai-recap-week">{formatIsoWeekBadge(recap.weekKey, lang)}</span>}
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busy}
            onClick={() => void handleGenerate()}
          >
            <RefreshCw size={13} />
            <span>
              {busy
                ? lang === 'id' ? 'Merangkum…' : 'Thinking…'
                : recap
                  ? lang === 'id' ? 'Perbarui' : 'Refresh'
                  : lang === 'id' ? 'Buat ringkasan' : 'Generate recap'}
            </span>
          </button>
        </header>

        {!recap ? (
          <p className="muted-hint" style={{ margin: 0 }}>
            {lang === 'id'
              ? 'Ketuk “Buat ringkasan” untuk merangkum pikiranmu minggu ini dan melihat ide yang mungkin nyambung.'
              : 'Tap “Generate recap” to summarize your thoughts and spot up to three possible connections.'}
          </p>
        ) : (
          <>
            <p className="ai-recap-summary">{stripInternalIdsFromText(recap.summary)}</p>

            {recap.bullets.length > 0 && (
              <ul className="ai-recap-bullets">
                {recap.bullets.map((b, idx) => {
                  const real = findThought(b.thoughtId);
                  if (!real) return null;
                  return (
                    <li key={`${b.thoughtId}-${idx}`}>
                      <button
                        type="button"
                        className="ai-recap-bullet-btn"
                        onClick={() => onOpenItem('thought', real.id, real.spaceId)}
                      >
                        <span>{stripInternalIdsFromText(b.text)}</span>
                        <ArrowUpRight size={13} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {pendingSuggestions.length > 0 && (
              <div className="ai-recap-suggestions">
                <h4 className="settings-subheading">
                  {lang === 'id' ? 'Mungkin nyambung' : 'Possible connections'}
                </h4>
                {pendingSuggestions.map((s) => {
                  const a = findThought(s.fromId);
                  const b = findThought(s.toId);
                  if (!a || !b) return null;
                  return (
                    <div key={s.id} className="ai-suggestion-row">
                      <div className="ai-suggestion-pair">
                        <button
                          type="button"
                          className="ai-suggestion-link"
                          onClick={() => onOpenItem('thought', a.id, a.spaceId)}
                        >
                          {thoughtHeadline(a)}
                        </button>
                        <span className="ai-suggestion-arrow">↔</span>
                        <button
                          type="button"
                          className="ai-suggestion-link"
                          onClick={() => onOpenItem('thought', b.id, b.spaceId)}
                        >
                          {thoughtHeadline(b)}
                        </button>
                      </div>
                      <p className="ai-suggestion-reason">{stripInternalIdsFromText(s.reason)}</p>
                      <div className="ai-suggestion-actions">
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => void handleDecision(s.id, 'connect')}
                        >
                          <Link2 size={13} />
                          <span>{lang === 'id' ? 'Sambungkan' : 'Connect'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => void handleDecision(s.id, 'dismiss')}
                        >
                          <X size={13} />
                          <span>{lang === 'id' ? 'Enggak' : 'No'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
