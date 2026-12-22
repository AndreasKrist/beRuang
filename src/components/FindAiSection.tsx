import React, { useEffect, useState } from 'react';
import { Copy, MessageSquarePlus, Sparkles } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { BearAvatar } from './BearMascot';
import { BearStreamText, BearTypingDots } from './BearTypingEffect';
import { useLanguage } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import { useResilientAction, useResilientQuery } from '../utils/useResilientConvex';

const qGetAiRecapState = makeFunctionReference<'query'>('aiRecap:getAiRecapState');
const aAskFindAi = makeFunctionReference<'action'>('aiRecap:askFindAi');

interface FindAiSectionProps {
  sessionToken: string;
  query: string;
  onSaveThought: (text: string) => void;
}

export const FindAiSection: React.FC<FindAiSectionProps> = ({
  sessionToken,
  query,
  onSaveThought,
}) => {
  const [lang] = useLanguage();
  const { data: state } = useResilientQuery<{
    globalEnabled: boolean;
    features?: { recap: boolean; find: boolean; chat: boolean };
    userEnabled: boolean;
  }>(
    qGetAiRecapState,
    'aiRecap:getAiRecapState',
    sessionToken ? { sessionToken } : 'skip'
  );
  const askFindAct = useResilientAction<{
    ok: boolean;
    answer?: string;
    blocked?: boolean;
    message?: string;
  }>(aAskFindAi, 'aiRecap:askFindAi');

  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [streamDone, setStreamDone] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Clear previous answer whenever query changes noticeably
  useEffect(() => {
    setAnswer(null);
    setStreamDone(false);
    setNotice(null);
    setCopied(false);
  }, [query]);

  // Completely invisible if Master AI, Find AI feature, or user opt-in is OFF
  if (!state || !state.globalEnabled || !(state.features?.find ?? true) || !state.userEnabled) {
    return null;
  }

  if (query.trim().length < 2) return null;

  const handleAsk = async () => {
    setBusy(true);
    setNotice(null);
    setAnswer(null);
    try {
      const res = await askFindAct({ sessionToken, query: query.trim() });
      if (res.ok && res.answer) {
        setStreamDone(false);
        setAnswer(res.answer);
      } else {
        setNotice(res.message || (lang === 'id' ? 'Beruang belum bisa menjawab sekarang.' : 'Could not ask the bear right now.'));
      }
    } catch (err) {
      setNotice(friendlyError(err, lang === 'id' ? 'Belum bisa terhubung ke AI Beruang sekarang.' : 'Could not reach Bear AI right now.'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!answer) return;
    try {
      await navigator.clipboard.writeText(answer);
      setNotice(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setNotice(lang === 'id' ? 'Tidak bisa menyalin otomatis. Pilih jawabannya lalu salin sendiri.' : 'Copy unavailable. Select the answer and copy it manually.');
    }
  };

  return (
    <div className="find-ai-box">
      <div className="find-ai-head">
        <span className="find-ai-label">
          <Sparkles size={14} />
          <span>{lang === 'id' ? 'Tanya Beruang AI' : 'Ask Bear AI'}</span>
        </span>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={busy}
          onClick={() => void handleAsk()}
        >
          <Sparkles size={13} />
          <span>
            {busy
              ? lang === 'id' ? 'Berpikir…' : 'Thinking…'
              : answer
                ? lang === 'id' ? 'Tanya lagi' : 'Ask again'
                : lang === 'id' ? 'Tanyakan ke Beruang' : 'Ask Bear about this'}
          </span>
        </button>
      </div>

      {busy && (
        <div className="find-ai-reply find-ai-reply--typing">
          <BearAvatar mood="curious" size={26} />
          <BearTypingDots label={lang === 'id' ? 'Beruang sedang mengetik…' : 'Bear is typing…'} />
        </div>
      )}

      {notice && (
        <div className="find-ai-reply find-ai-reply--notice" role="status">
          <BearAvatar mood="curious" size={26} />
          <BearStreamText text={notice} animate />
        </div>
      )}

      {answer && (
        <div className="find-ai-reply">
          <BearAvatar mood="happy" size={26} />
          <div className="find-ai-reply__body">
            <BearStreamText
              text={answer}
              animate
              onDone={() => setStreamDone(true)}
            />
            {streamDone && (
              <div className="find-ai-reply__actions">
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => onSaveThought(answer)}
                >
                  <MessageSquarePlus size={13} />
                  <span>{lang === 'id' ? 'Simpan jadi Pikiran' : 'Save as Thought'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => void handleCopy()}
                >
                  <Copy size={13} />
                  <span>{copied ? (lang === 'id' ? 'Tersalin' : 'Copied') : (lang === 'id' ? 'Salin' : 'Copy')}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
