import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import type { DesignCommentReply, DesignCommentThread } from '../files';
import type { Point } from '../model/types';
import { useSay } from '../strings';
import { friendlyError } from '../../utils/friendlyError';
import { CommentsOverlay } from './CommentsOverlay';

/** Comments pinned to a design, wherever they are kept. */
export interface CommentsApi {
  list: () => Promise<DesignCommentThread[]>;
  add: (pageId: string, x: number, y: number, text: string) => Promise<DesignCommentThread>;
  reply: (commentId: string, text: string) => Promise<DesignCommentReply>;
  resolve: (commentId: string, resolved: boolean) => Promise<void>;
  remove: (commentId: string) => Promise<void>;
}

interface Props { editor: Editor; api: CommentsApi; draftAt: Point | null; onDraftDone: () => void; onNotice: (text: string) => void; /** Where to also list them all, next to the canvas. */ list?: HTMLElement | null }

export function DesignComments({ editor, api, draftAt, onDraftDone, onNotice, list }: Props) {
  const say = useSay();
  const [comments, setComments] = useState<DesignCommentThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api.list().then((list) => { if (live) setComments(list); }).catch(() => {});
    return () => { live = false; };
  }, [api]);
  useEffect(() => { if (draftAt) setActiveId(null); }, [draftAt]);
  const attempt = async (work: () => Promise<void>) => { try { await work(); } catch (e) { onNotice(friendlyError(e, say('commentFailed'))); } };
  const change = (id: string, next: (c: DesignCommentThread) => DesignCommentThread) => setComments((all) => all.map((c) => (c.id === id ? next(c) : c)));
  const pageId = useStore(editor.store, (s) => s.pageId);
  const here = comments.filter((c) => c.pageId === pageId);
  const show = (c: DesignCommentThread) => {
    onDraftDone();
    setActiveId(c.id);
    const { camera: { zoom }, viewport: v } = editor.state;
    editor.set({ camera: { x: c.x - v.width / 2 / zoom, y: c.y - v.height / 2 / zoom, zoom } });
  };
  return (
    <>
    {list && createPortal(here.length ? (
      <ol className="de-comment-list">
        {here.map((c, i) => (
          <li key={c.id}>
            <button type="button" aria-current={activeId === c.id || undefined} data-resolved={c.resolved || undefined} onClick={() => show(c)}>
              <strong>{i + 1}. {c.authorName}</strong>
              <span>{c.text}</span>
              {c.replies.length > 0 && <small>{say('commentReplies', { count: c.replies.length })}</small>}
            </button>
          </li>
        ))}
      </ol>
    ) : <p className="de-hint">{say('commentsEmpty')}</p>, list)}
    <CommentsOverlay
      editor={editor} comments={comments} draftAt={draftAt} activeId={activeId} onSelect={setActiveId} onCancelDraft={onDraftDone}
      onCreate={(page, x, y, text) => attempt(async () => {
        const made = await api.add(page, x, y, text);
        setComments((all) => [...all, made]);
        onDraftDone();
        setActiveId(made.id);
      })}
      onReply={(id, text) => attempt(async () => { const reply = await api.reply(id, text); change(id, (c) => ({ ...c, resolved: false, replies: [...c.replies, reply] })); })}
      onResolve={(id, resolved) => attempt(async () => { await api.resolve(id, resolved); change(id, (c) => ({ ...c, resolved })); })}
      onDelete={(id) => attempt(async () => { await api.remove(id); setComments((all) => all.filter((c) => c.id !== id)); setActiveId(null); })}
    />
    </>
  );
}
