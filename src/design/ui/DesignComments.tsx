import { useEffect, useState } from 'react';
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

interface Props { editor: Editor; api: CommentsApi; draftAt: Point | null; onDraftDone: () => void; onNotice: (text: string) => void }

export function DesignComments({ editor, api, draftAt, onDraftDone, onNotice }: Props) {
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
  return (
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
  );
}
