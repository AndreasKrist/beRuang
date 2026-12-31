import { StudioDialog } from './StudioDialog';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquarePlus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { makeFunctionReference } from 'convex/server';
import { BearAvatar } from './BearMascot';
import { BearStreamText, BearTypingDots } from './BearTypingEffect';
import { useLanguage } from '../i18n/translations';
import { BearBatch, BearRichText, bearError, type Batch } from './BearBatch';
import type { BearResult, ReviewFilter } from '../../convex/bearTools';
import { useWorkspace } from '../store/WorkspaceContext';
import { plainBearText } from '../utils/bearText';
import { dayKey } from '../utils/dueDates';
import { useMedia, useWide } from '../utils/media';
import { thoughtHeadline } from '../utils/thoughtsMigration';
import { popoverOpen } from './Popover';
import { formatResetTime } from '../utils/planLimits';
import { RecallReview } from './RecallReview';
import { useResilientAction, useResilientQuery } from '../utils/useResilientConvex';
import type { EntityKind, ShowToast } from '../types/workspace';

const qGetAiRecapState = makeFunctionReference<'query'>('aiRecap:getAiRecapState');
const qGetUserAiUsage = makeFunctionReference<'query'>('aiRecap:getUserAiUsage');
const aAskBearChat = makeFunctionReference<'action'>('aiRecap:askBearChat');

const qUndo = makeFunctionReference<'query'>('bear:undoHistory');

const MAX_CHARS = 600;

interface ChatTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  blocked?: boolean;
  batch?: Batch;
  status?: 'pending' | 'done' | 'undone' | 'cancelled';
  links?: BearResult['links'];
  review?: ReviewFilter;
  /** True while the streaming reveal animation is still typing out. */
  streaming?: boolean;
}

interface BearChatLauncherProps {
  sessionToken: string;
  current: string;
  selected?: string;
  onChanged: () => Promise<void>;
  onOpenItem: (kind: EntityKind, id: string, space?: string) => void;
  onSaveThought: (text: string) => void;
  onToast: ShowToast;
}

export const BearChatLauncher: React.FC<BearChatLauncherProps> = ({
  sessionToken,
  onSaveThought, current, selected, onOpenItem, onChanged,
  onToast,
}) => {
  const [lang] = useLanguage();
  const { state: wsState } = useWorkspace();
  const noteRefs = wsState.thoughts;
  const { data: state } = useResilientQuery<{
    globalEnabled: boolean;
    features?: { recap: boolean; find: boolean; chat: boolean };
    userEnabled: boolean;
  }>(
    qGetAiRecapState,
    'aiRecap:getAiRecapState',
    sessionToken ? { sessionToken } : 'skip'
  );
  const askBearAct = useResilientAction<BearResult>(
    aAskBearChat,
    'aiRecap:askBearChat'
  );

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [review, setReview] = useState<ReviewFilter>();
  const [showHistory, setShowHistory] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);
  const active = state?.globalEnabled && state.userEnabled && state.features?.chat;
  const { data: aiUsage, refetch: refetchUsage } = useResilientQuery<{
    monthKey: string;
    monthlyResetAt: number;
    planName: string;
    planSlug?: string;
    messages: { used: number; limit: number | null; bonus: number; remaining: number | null };
    dailyChanges: { used: number; limit: number | null; remaining: number | null; resetAt: number | null };
    recaps: { used: number; limit: number | null; remaining: number | null };
    globalBusy: boolean;
  } | null>(
    qGetUserAiUsage,
    'aiRecap:getUserAiUsage',
    active && sessionToken ? { sessionToken } : 'skip'
  );
  const { data: past } = useResilientQuery<Batch[]>(qUndo, 'bear:undoHistory',
    open && active && showHistory ? { sessionToken } : 'skip');
  const scrollRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  /** Room for the notes and the Bear next to each other. */
  const beside = useMedia('(min-width: 1200px)');
  const fab = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const close = () => { setOpen(false); if (wide) fab.current?.focus({ preventScroll: true }); };
  useEffect(() => {
    if (!open || !wide) return;
    input.current?.focus();
    // The page moves over, so nothing of it is covered.
    document.documentElement.dataset.bear = 'open';
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || popoverOpen() || document.querySelector('dialog[open], .todo-row.is-open')) return;
      setOpen(false);
      fab.current?.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', key);
    return () => { delete document.documentElement.dataset.bear; window.removeEventListener('keydown', key); };
  }, [open, wide]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  // Completely hidden if Master AI, Ask Bear feature, or user opt-in is OFF
  if (!state || !state.globalEnabled || !(state.features?.chat ?? true) || !state.userEnabled) {
    return null;
  }

  const id = lang === 'id';
  // Only about something that is really there. Friends' notes stay out.
  const own = (noteRefs ?? []).filter((t) => !t.isFromSharedSpace && !t.tags.includes('prompt')).sort((a, b) => b.updatedAt - a.updatedAt);
  const tag = own.flatMap((t) => t.tags)[0];
  const untagged = own.find((t) => !t.tags.length && t.body.trim());
  const name = untagged && thoughtHeadline(untagged);
  const about = name && (name.length > 42 ? `${name.slice(0, 41).trimEnd()}…` : name);
  const starters = [
    id ? 'Ubah catatan hari ini jadi tugas' : 'Turn today’s notes into tasks',
    id ? 'Kuis aku tentang ruang ini' : 'Quiz me on this space',
    tag ? (id ? `Rangkum catatanku tentang #${tag}` : `Sum up my notes about #${tag}`)
      : about ? (id ? `Beri tag yang cocok untuk “${about}”` : `Give “${about}” fitting tags`)
        : (id ? 'Cari catatan minggu ini' : 'Find my notes from this week'),
  ];
  const openItem = (kind: EntityKind, item: string, space?: string) => {
    // Next to the Bear, what was opened is in sight.
    if (!beside) setOpen(false);
    setReview(undefined);
    onOpenItem(kind, item, space);
  };
  const openNote = (noteId: string, spaceId: string) => openItem('thought', noteId, spaceId);
  const handleBatchChanged = async () => {
    await onChanged();
    void refetchUsage();
  };
  const batchProps = { sessionToken, onChanged: handleBatchChanged, openItem, notes: noteRefs, review: setReview, onBusy: setChanging, disabled: changing || busy };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy || changing) return;
    if (text.length > MAX_CHARS) {
      onToast(bearError('guard', lang));
      return;
    }

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    const historyToSend = messages
      .filter((m) => !m.blocked && !m.batch && m.text)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userTurn]);
    setDraft('');
    setBusy(true);

    try {
      const res = await askBearAct({
        sessionToken,
        message: text,
        history: historyToSend,
        today: dayKey(), offset: new Date().getTimezoneOffset(), current, selected, language: lang,
      });

      const answer = res.ok
        ? res.reply ?? (res.review ? (id ? 'Sesi Ingat lagi siap.' : 'Recall is ready.') : '')
        : bearError(res.error ?? 'network', lang, res.errorDetail, res.limitMeta);
      setMessages(prev => [...prev, {
        id: 'm-' + Date.now(), role: 'model', text: answer, blocked: !res.ok, streaming: !!answer && !res.batch,
        batch: res.batch, links: res.links, review: res.review,
      }]);
      void refetchUsage();
      if (res.review) setReview(res.review);
    } catch {
      onToast(bearError('network', lang));
    } finally {
      setBusy(false);
    }
  };

  const shell = (
    <div className="bear-chat-shell">
      <header className="bear-chat-head">
        <div className="bear-chat-head__title">
          <BearAvatar mood="happy" size={34} />
          <div>
            <strong>
              <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {lang === 'id' ? 'Tanya Beruang' : 'Ask the Bear'}
            </strong>
            <span>
              {lang === 'id'
                ? 'Tinjau setiap perubahan sebelum disimpan.'
                : 'Review every change before it’s saved.'}
            </span>
          </div>
        </div>
        <div className="bear-chat-head__actions">
          {messages.length > 0 && (
            <button
              type="button"
              className="icon-btn"
              title={lang === 'id' ? 'Mulai obrolan baru' : 'Clear chat'}
              aria-label={lang === 'id' ? 'Mulai obrolan baru' : 'Clear chat'}
              disabled={busy || changing}
              onClick={() => { setMessages([]); setShowHistory(false); }}
            >
              <Trash2 size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'id' ? 'Tutup' : 'Close'}
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="bear-chat-messages" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="bear-chat-empty">
            <BearAvatar mood="curious" size={56} />
            <p>
              {lang === 'id'
                ? 'Cari catatan, buat tugas, atau mulai kuis. Sebut nama ruang kalau mau ubah isi ruang bersama.'
                : 'Find notes, make tasks, or start a quiz. To change something in a shared space, say its name.'}
            </p>
            <div className="bear-chat-starters">
              {starters.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="bear-chat-starter"
                  onClick={() => void sendMessage(s)}
                >
                  {s}
                </button>
              ))}
            </div>
            <button type="button" className="bear-chat-save-btn" onClick={() => setShowHistory(!showHistory)}
              aria-expanded={showHistory}>{id ? 'Perubahan terakhir' : 'Recent changes'}</button>
            {showHistory && past && <div className="bear-history">
              {!past.length && <p>{id ? 'Belum ada perubahan.' : 'No changes yet.'}</p>}
              {past.filter(batch => !hidden.includes(batch.id)).map(batch =>
                <BearBatch key={batch.id} {...batchProps} batch={batch} status="done"
                  onStatus={() => setHidden(prev => [...prev, batch.id])}/>)}
            </div>}
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`bear-chat-msg bear-chat-msg--${m.role} ${m.blocked ? 'is-blocked' : ''}`}
            >
              {m.role === 'model' && <BearAvatar mood={m.blocked ? 'curious' : 'happy'} size={24} />}
              <div className="bear-chat-bubble">
                {m.role === 'model' ? m.text && (
                  <BearStreamText
                    text={m.text}
                    animate={Boolean(m.streaming)}
                    notes={noteRefs}
                    onOpenNote={openNote}
                    onProgress={() => {
                      if (scrollRef.current) {
                        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
                      }
                    }}
                    onDone={() => {
                      setMessages((prev) =>
                        prev.map((item) =>
                          item.id === m.id && item.streaming ? { ...item, streaming: false } : item
                        )
                      );
                    }}
                  />
                ) : (
                  <p><BearRichText text={m.text} notes={noteRefs} onOpenNote={openNote} /></p>
                )}
                {m.batch && <BearBatch {...batchProps} batch={m.batch} status={m.status ?? 'pending'}
                  onStatus={status => setMessages(prev => prev.map(t => t.id === m.id ? { ...t, status } : t))} />}
                {m.links?.map(l => <button className="bear-item-link" key={l.kind + l.id} type="button"
                  onClick={() => openItem(l.kind, l.id, l.spaceId)}>{plainBearText(l.label)} ↗</button>)}
                {m.review && <button type="button" className="bear-chat-save-btn" onClick={() => setReview(m.review)}>
                  {id ? 'Mulai Ingat lagi' : 'Start Recall'}</button>}
                {m.role === 'model' && m.text && !m.batch && !m.review && !m.blocked && !m.streaming && (
                  <button
                    type="button"
                    className="bear-chat-save-btn"
                    onClick={() => {
                      onSaveThought(m.text);
                      onToast(lang === 'id' ? 'Disimpan ke Pikiran!' : 'Saved as a Thought!');
                    }}
                  >
                    <MessageSquarePlus size={12} />
                    <span>{lang === 'id' ? 'Simpan jadi Pikiran' : 'Save as Thought'}</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
        {busy && (
          <div className="bear-chat-msg bear-chat-msg--model">
            <BearAvatar mood="curious" size={24} />
            <div className="bear-chat-bubble bear-chat-bubble--typing">
              <BearTypingDots label={lang === 'id' ? 'Beruang sedang mengetik…' : 'Bear is typing…'} />
            </div>
          </div>
        )}
      </div>

      <form
        className="bear-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(draft);
        }}
      >
        <textarea
          ref={input}
          className="bear-chat-input"
          rows={2}
          aria-label={id ? 'Pesan untuk Beruang' : 'Message Bear'}
          maxLength={MAX_CHARS}
          placeholder={
            lang === 'id'
              ? 'Tanya catatan atau minta bantuan…'
              : 'Ask about your notes or request a change…'
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void sendMessage(draft);
            }
          }}
        />
        <div className="bear-chat-form__foot">
          <span className="muted-hint bear-chat-quota">
            {aiUsage ? (
              aiUsage.globalBusy ? (
                <span className="bear-chat-quota__warn">
                  {id
                    ? `Kapasitas bersama penuh · reset ${formatResetTime(aiUsage.monthlyResetAt, lang)}`
                    : `Shared capacity full · resets ${formatResetTime(aiUsage.monthlyResetAt, lang)}`}
                </span>
              ) : aiUsage.messages.limit === null ? (
                id
                  ? `${aiUsage.messages.used} dipakai bulan ini · Tanpa batas`
                  : `${aiUsage.messages.used} used this month · Unlimited`
              ) : (
                <span className={(aiUsage.messages.remaining ?? 0) <= 5 ? 'bear-chat-quota__warn' : undefined}>
                  {id
                    ? `Sisa ${aiUsage.messages.remaining}/${aiUsage.messages.limit} · reset ${formatResetTime(aiUsage.monthlyResetAt, lang)}`
                    : `${aiUsage.messages.remaining}/${aiUsage.messages.limit} left · resets ${formatResetTime(aiUsage.monthlyResetAt, lang)}`}
                </span>
              )
            ) : (
              `${draft.length}/${MAX_CHARS}`
            )}
          </span>
          <button
            type="submit"
            className="btn btn--primary btn--sm"
            disabled={busy || changing || draft.trim().length < 2}
          >
            <Send size={13} />
            <span>{lang === 'id' ? 'Kirim' : 'Send'}</span>
          </button>
        </div>
      </form>
    </div>
  );

  return (
    <>
      <button
        type="button"
        ref={fab}
        className="bear-chat-fab"
        aria-expanded={wide ? open : undefined}
        aria-label={lang === 'id' ? 'Tanya Beruang' : 'Ask Bear'}
        title={lang === 'id' ? 'Tanya Beruang' : 'Ask Bear'}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <BearAvatar mood="curious" size={26} />
        <span>{lang === 'id' ? 'Tanya Beruang' : 'Ask Bear'}</span>
      </button>

      {review && open && <RecallReview sessionToken={sessionToken} today={dayKey()} filter={review}
        onClose={() => setReview(undefined)} onOpenItem={openItem} onToast={onToast} />}
      {wide ? open && createPortal(<aside className="bear-panel" aria-label={id ? 'Tanya Beruang' : 'Ask the Bear'}>{shell}</aside>, document.body) : (
        <StudioDialog open={open} className="bear-chat-dialog" aria-label={id ? 'Tanya Beruang' : 'Ask the Bear'} onCancel={() => setOpen(false)}
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
          {shell}
        </StudioDialog>
      )}
    </>
  );
};
