import React, { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { useAction, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import { BearAvatar } from './BearMascot';
import { BearStreamText, BearTypingDots } from './BearTypingEffect';
import { useLanguage } from '../i18n/translations';
import { friendlyError } from '../utils/friendlyError';
import type { ShowToast } from '../types/workspace';

const qGetAiRecapState = makeFunctionReference<'query'>('aiRecap:getAiRecapState');
const aAskBearChat = makeFunctionReference<'action'>('aiRecap:askBearChat');

const MAX_CHARS = 600;

interface ChatTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  blocked?: boolean;
  /** True while the streaming reveal animation is still typing out. */
  streaming?: boolean;
}

interface BearChatLauncherProps {
  sessionToken: string;
  onSaveThought: (text: string) => void;
  onToast: ShowToast;
}

export const BearChatLauncher: React.FC<BearChatLauncherProps> = ({
  sessionToken,
  onSaveThought,
  onToast,
}) => {
  const [lang] = useLanguage();
  const state = useQuery(qGetAiRecapState, sessionToken ? { sessionToken } : 'skip') as
    | {
        globalEnabled: boolean;
        features?: { recap: boolean; find: boolean; chat: boolean };
        userEnabled: boolean;
      }
    | undefined;
  const askBearAct = useAction(aAskBearChat);

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  // Completely hidden if Master AI, Ask Bear feature, or user opt-in is OFF
  if (!state || !state.globalEnabled || !(state.features?.chat ?? true) || !state.userEnabled) {
    return null;
  }

  const starters =
    lang === 'id'
      ? [
          'Apa benang merah dari pikiran-pikiranku belakangan ini?',
          'Bantu rapikan ideku jadi satu paragraf yang tenang.',
          'Ide mana dari catatanku yang menarik buat disambungkan?',
        ]
      : [
          'What themes keep coming up in my recent thoughts?',
          'Help me turn a messy idea into one clean paragraph.',
          'Which of my recent thoughts would be interesting to connect?',
        ];

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy) return;
    if (text.length > MAX_CHARS) {
      onToast(`Keep it under ${MAX_CHARS} characters.`);
      return;
    }

    const userTurn: ChatTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    const historyToSend = messages
      .filter((m) => !m.blocked)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userTurn]);
    setDraft('');
    setBusy(true);

    try {
      const res = (await askBearAct({
        sessionToken,
        message: text,
        history: historyToSend,
      })) as { ok: boolean; reply?: string; blocked?: boolean; message?: string };

      if (res.ok && res.reply) {
        setMessages((prev) => [
          ...prev,
          { id: `m-${Date.now()}`, role: 'model', text: res.reply!, streaming: true },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `m-${Date.now()}`,
            role: 'model',
            text:
              res.message ||
              (lang === 'id'
                ? 'Maaf, aku lagi nggak bisa menjawab sekarang.'
                : 'Sorry, I could not answer right now.'),
            blocked: Boolean(res.blocked),
            streaming: true,
          },
        ]);
      }
    } catch (err) {
      onToast(friendlyError(err, 'Could not reach Bear AI right now.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="bear-chat-fab"
        aria-label={lang === 'id' ? 'Tanya Beruang' : 'Ask the Bear'}
        title={lang === 'id' ? 'Tanya Beruang' : 'Ask the Bear'}
        onClick={() => setOpen(true)}
      >
        <BearAvatar mood="curious" size={26} />
        <span>{lang === 'id' ? 'Tanya Beruang' : 'Ask Bear'}</span>
      </button>

      <dialog
        ref={dialogRef}
        className="bear-chat-dialog"
        aria-label={lang === 'id' ? 'Tanya Beruang' : 'Ask the Bear'}
        onCancel={(e) => {
          e.preventDefault();
          setOpen(false);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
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
                    ? 'Teman mikir & nulis paragraf dari catatanmu sendiri (tanpa ngoding).'
                    : 'Your calm thinking partner for ideas & paragraphs (no coding dumps).'}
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
                  onClick={() => setMessages([])}
                >
                  <Trash2 size={16} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setOpen(false)}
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
                    ? 'Hai! Mau ngobrolin ide apa hari ini? Aku baca pikiran pribadimu sebagai konteks — nggak pernah nyentuh ruang bersama atau foto.'
                    : 'Hi! What’s on your mind today? I use only your own private text thoughts for context — never shared spaces or photos.'}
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
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`bear-chat-msg bear-chat-msg--${m.role} ${m.blocked ? 'is-blocked' : ''}`}
                >
                  {m.role === 'model' && <BearAvatar mood={m.blocked ? 'curious' : 'happy'} size={24} />}
                  <div className="bear-chat-bubble">
                    {m.role === 'model' ? (
                      <BearStreamText
                        text={m.text}
                        animate={Boolean(m.streaming)}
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
                      <p>{m.text}</p>
                    )}
                    {m.role === 'model' && !m.blocked && !m.streaming && (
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
              className="bear-chat-input"
              rows={2}
              maxLength={MAX_CHARS}
              placeholder={
                lang === 'id'
                  ? 'Tanya ide, minta rangkum, atau tulis paragraf…'
                  : 'Ask about your thoughts, brainstorm, or draft a paragraph…'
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
              <span className="muted-hint">
                {draft.length}/{MAX_CHARS}
              </span>
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={busy || draft.trim().length < 2}
              >
                <Send size={13} />
                <span>{lang === 'id' ? 'Kirim' : 'Send'}</span>
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </>
  );
};
