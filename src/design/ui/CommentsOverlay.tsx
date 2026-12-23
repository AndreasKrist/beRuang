import React, { useEffect, useRef, useState } from 'react';
import { Check, MessageSquare, Send, Trash2, X } from 'lucide-react';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import type { DesignCommentThread } from '../files';
import type { Point } from '../model/types';
import { useSay } from '../strings';
import { IconButton } from './controls';
import { giveBack } from './modal';

interface Props {
  editor: Editor;
  comments: DesignCommentThread[];
  draftAt: Point | null;
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onCancelDraft: () => void;
  onCreate: (pageId: string, x: number, y: number, text: string) => Promise<void>;
  onReply: (commentId: string, text: string) => Promise<void>;
  onResolve: (commentId: string, resolved: boolean) => Promise<void>;
  onDelete: (commentId: string) => Promise<void>;
}

export function CommentsOverlay({
  editor,
  comments,
  draftAt,
  activeId,
  onSelect,
  onCancelDraft,
  onCreate,
  onReply,
  onResolve,
  onDelete,
}: Props) {
  const say = useSay();
  const camera = useStore(editor.store, (s) => s.camera);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const tool = useStore(editor.store, (s) => s.tool);
  const viewport = useStore(editor.store, (s) => s.viewport);
  const [draftText, setDraftText] = useState('');
  const [replyText, setReplyText] = useState('');
  const [busy, setBusy] = useState(false);

  const thread = useRef<HTMLDivElement>(null);
  // A thread that opens takes the focus, and gives it back to its pin or the list.
  useEffect(() => {
    if (!activeId || !thread.current) return;
    const [el, before] = [thread.current, document.activeElement];
    el.focus({ preventScroll: true });
    return () => giveBack(el, before);
  }, [activeId]);

  const pageComments = comments.filter((c) => c.pageId === pageId);
  const visible = tool === 'comment' || activeId !== null || draftAt !== null;
  if (!visible) return null;

  const toScreen = (pt: Point) => ({
    x: (pt.x - camera.x) * camera.zoom,
    y: (pt.y - camera.y) * camera.zoom,
  });

  const active = activeId ? pageComments.find((c) => c.id === activeId) ?? null : null;

  const clampPopover = (pt: Point) => ({
    left: Math.max(12, Math.min(Math.max(12, viewport.width - 284), pt.x + 18)),
    top: Math.max(12, Math.min(Math.max(12, viewport.height - 260), pt.y - 16)),
  });

  const submitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftAt || !draftText.trim() || busy) return;
    setBusy(true);
    try {
      await onCreate(pageId, draftAt.x, draftAt.y, draftText.trim());
      setDraftText('');
    } finally {
      setBusy(false);
    }
  };

  const submitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!active || !replyText.trim() || busy) return;
    setBusy(true);
    try {
      await onReply(active.id, replyText.trim());
      setReplyText('');
    } finally {
      setBusy(false);
    }
  };

  const formatTime = (ms: number) =>
    new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);

  return (
    <div className="de-comments-layer" role="group" aria-label={say('comment')}>
      {pageComments.map((c, idx) => {
        const pos = toScreen(c);
        if (pos.x < -24 || pos.y < -24 || pos.x > viewport.width + 24 || pos.y > viewport.height + 24) return null;
        return (
          <button
            key={c.id}
            type="button"
            className={`de-pin${c.resolved ? ' is-resolved' : ''}${activeId === c.id ? ' is-active' : ''}`}
            style={{ left: pos.x, top: pos.y }}
            aria-label={`${c.authorName}: ${c.text.slice(0, 40)}`}
            onClick={(e) => {
              e.stopPropagation();
              onCancelDraft();
              onSelect(activeId === c.id ? null : c.id);
            }}
          >
            {c.resolved ? <Check size={12} /> : <span>{idx + 1}</span>}
          </button>
        );
      })}

      {draftAt && (
        <>
          <span className="de-pin is-active" style={{ left: toScreen(draftAt).x, top: toScreen(draftAt).y }}>
            <MessageSquare size={11} />
          </span>
          <form
            className="de-comment-pop"
            style={clampPopover(toScreen(draftAt))}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void submitDraft(e)}
          >
            <header className="de-comment-pop__head">
              <strong>{say('newComment')}</strong>
              <IconButton label={say('close')} onClick={() => { setDraftText(''); onCancelDraft(); }}><X size={14} /></IconButton>
            </header>
            <textarea
              className="de-comment-pop__input"
              rows={2}
              autoFocus
              maxLength={1000}
              aria-label={say('newComment')}
              placeholder={say('commentPlaceholder')}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.stopPropagation(); onCancelDraft(); }
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void submitDraft(e); }
              }}
            />
            <div className="de-comment-pop__foot">
              <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !draftText.trim()}>
                <Send size={12} />
                <span>{say('postComment')}</span>
              </button>
            </div>
          </form>
        </>
      )}

      {active && (
        <div
          className="de-comment-pop"
          role="dialog"
          aria-label={`${say('comment')}: ${active.authorName}`}
          ref={thread}
          key={active.id}
          tabIndex={-1}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onSelect(null); } }}
          style={clampPopover(toScreen(active))}
          onClick={(e) => e.stopPropagation()}
        >
          <header className="de-comment-pop__head">
            <strong>{active.authorName}</strong>
            <div className="de-comment-pop__tools">
              <IconButton
                label={say(active.resolved ? 'reopenComment' : 'resolveComment')}
                on={active.resolved}
                onClick={() => void onResolve(active.id, !active.resolved)}
              >
                <Check size={14} />
              </IconButton>
              {active.canRemove !== false && <IconButton label={say('delete')} onClick={() => void onDelete(active.id)}>
                <Trash2 size={13} />
              </IconButton>}
              <IconButton label={say('close')} onClick={() => onSelect(null)}>
                <X size={14} />
              </IconButton>
            </div>
          </header>
          <div className="de-comment-thread">
            <div className="de-comment-msg">
              <p>{active.text}</p>
              <small>{formatTime(active.createdAt)}</small>
            </div>
            {active.replies.map((rep) => (
              <div key={rep.id} className="de-comment-msg de-comment-msg--reply">
                <strong>{rep.authorName}</strong>
                <p>{rep.text}</p>
                <small>{formatTime(rep.createdAt)}</small>
              </div>
            ))}
          </div>
          <form className="de-comment-reply" onSubmit={(e) => void submitReply(e)}>
            <input
              className="de-hex"
              type="text"
              maxLength={1000}
              aria-label={say('replyPlaceholder')}
              placeholder={say('replyPlaceholder')}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
            />
            <button type="submit" className="de-icon" aria-label={say('postComment')} disabled={busy || !replyText.trim()}>
              <Send size={13} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
