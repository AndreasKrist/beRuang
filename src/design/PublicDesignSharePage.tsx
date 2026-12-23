import { builtinImage } from './builtins';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Code2, ExternalLink, LogIn, Maximize2, MessageSquare, Pencil, Play } from 'lucide-react';
import { useStore } from 'zustand';
import { BrandMark } from '../components/BrandMark';
import { cleanConvexArgs, queryConvexOverHttp } from '../utils/convexHttpFallback';
import '../styles/design.css';
import { Actions } from './actions';
import { connectCloud } from './cloud';
import { Editor } from './editorStore';
import { Engine } from './engine/engine';
import { assemble } from './live';
import type { ShareAccess } from './files';
import type { DesignDocument, Point } from './model/types';
import { useSay } from './strings';
import { DesignCanvas } from './ui/DesignCanvas';
import { DesignComments, type CommentsApi } from './ui/DesignComments';
import { InspectPanel } from './ui/InspectPanel';
import type { PreviewDevice } from './ui/PrototypePanel';
import { PrototypePlayer } from './ui/PrototypePlayer';

const GuestDesign = lazy(() => import('./GuestDesign'));

interface SharedPayload {
  name: string;
  id: string;
  mode: 'design' | 'prototype';
  access?: ShareAccess;
  updatedAt: number;
  parts: string[];
  /** Changes the saved parts don't have yet. */
  ops?: string[];
  imageUrls: Record<string, string>;
}

/** The signed-in person, when there is one. */
export interface ShareVisitor { sessionToken: string; userId: string }

interface Props {
  token: string;
  visitor: ShareVisitor | null;
  onSignIn: () => void;
  onOpenApp: () => void;
}

export default function PublicDesignSharePage({ token, visitor, onSignIn, onOpenApp }: Props) {
  const say = useSay();
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<{ id: string; doc: DesignDocument; mode: 'design' | 'prototype'; access: ShareAccess; imageUrls: Record<string, string> } | null>(null);
  const [editing, setEditing] = useState(false);
  /** Goes up after editing, to show the design as it is now. */
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    void queryConvexOverHttp<SharedPayload | null>(
      'designs:getPublicSharedDesign',
      cleanConvexArgs({ token }),
      20_000,
    ).then((res) => {
      if (!live) return;
      if (res.ok && res.value && Array.isArray(res.value.parts) && res.value.parts.length) {
        try {
          const parsed = assemble(JSON.parse(res.value.parts.join('')), res.value.ops);
          setPayload({ id: res.value.id ?? parsed.id, doc: parsed, mode: res.value.mode, access: res.value.access ?? 'view', imageUrls: res.value.imageUrls ?? {} });
        } catch {
          setPayload(null);
        }
      } else {
        setPayload(null);
      }
      setLoading(false);
    }).catch(() => {
      if (live) {
        setPayload(null);
        setLoading(false);
      }
    });
    return () => { live = false; };
  }, [token, round]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(t);
  }, [notice]);

  if (loading) {
    return (
      <div className="de-public-state">
        <BrandMark />
        <p>{say('shareLoading')}</p>
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="de-public-state">
        <BrandMark />
        <h1>{say('shareNotFound')}</h1>
        <p>{say('shareNotFoundHint')}</p>
        <button type="button" className="btn btn--primary" onClick={onOpenApp}>
          <ExternalLink size={15} />
          <span>{say('shareOpenInBeruang')}</span>
        </button>
      </div>
    );
  }

  if (editing && visitor && payload.access === 'edit') {
    return (
      <>
        <Suspense fallback={<div className="de-public-state"><BrandMark /><p>{say('shareLoading')}</p></div>}>
          <GuestDesign designId={payload.id} shareToken={token} sessionToken={visitor.sessionToken} userId={visitor.userId} onNotice={setNotice} onClose={() => { setEditing(false); setRound((n) => n + 1); }} />
        </Suspense>
        {notice && <div className="studio-toast de-notice" role="status" aria-live="polite"><span>{notice}</span></div>}
      </>
    );
  }

  return (
    <>
      <SharedViewer
        key={round}
        doc={payload.doc}
        designId={payload.id}
        token={token}
        access={payload.access}
        visitor={visitor}
        onSignIn={onSignIn}
        onEdit={() => setEditing(true)}
        initialMode={payload.mode}
        imageUrls={payload.imageUrls}
        onOpenApp={onOpenApp}
        onNotice={setNotice}
      />
      {notice && <div className="studio-toast de-notice" role="status" aria-live="polite"><span>{notice}</span></div>}
    </>
  );
}

function SharedViewer({
  doc,
  designId,
  token,
  access,
  visitor,
  onSignIn,
  onEdit,
  initialMode,
  imageUrls,
  onOpenApp,
  onNotice,
}: {
  doc: DesignDocument;
  designId: string;
  token: string;
  access: ShareAccess;
  visitor: ShareVisitor | null;
  onSignIn: () => void;
  onEdit: () => void;
  initialMode: 'design' | 'prototype';
  imageUrls: Record<string, string>;
  onOpenApp: () => void;
  onNotice: (msg: string) => void;
}) {
  const say = useSay();
  const [editor] = useState(() => {
    const ed = new Editor(doc);
    ed.setDevMode(true);
    return ed;
  });
  const [actions] = useState(() => new Actions(editor));
  const [engine, setEngine] = useState<Engine | null>(null);
  const [playing, setPlaying] = useState(initialMode === 'prototype');
  const [device, setDevice] = useState<PreviewDevice>('none');
  const [showInspect, setShowInspect] = useState(true);
  const [commentList, setCommentList] = useState<HTMLElement | null>(null);
  const zoom = useStore(editor.store, (s) => s.camera.zoom);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const tool = useStore(editor.store, (s) => s.tool);
  const [draft, setDraft] = useState<Point | null>(null);
  const noDraft = useCallback(() => setDraft(null), []);
  const comments = useMemo<CommentsApi | null>(() => {
    if (access === 'view' || !visitor) return null;
    const cloud = connectCloud(visitor.sessionToken, token);
    return {
      list: () => cloud.listComments!(designId),
      add: (page, x, y, text) => cloud.addComment!(designId, page, x, y, text),
      reply: (id, text) => cloud.replyComment!(designId, id, text),
      resolve: (id, resolved) => cloud.resolveComment!(designId, id, resolved),
      remove: (id) => cloud.deleteComment!(designId, id),
    };
  }, [access, visitor, token, designId]);
  const commenting = tool === 'comment' && !!comments;
  const inspecting = showInspect && !commenting;
  const mode = (on: boolean) => ({ className: `btn btn--sm ${on ? 'btn--primary' : 'btn--secondary'}`, 'aria-pressed': on });
  const pages = useMemo(() => Object.values(doc.pages).sort((a, b) => a.order.localeCompare(b.order)), [doc.pages]);

  useEffect(() => {
    let made: Engine | null = null;
    let gone = false;
    Engine.create(async (id) => {
      const img = doc.images[id];
      if (img?.asset) return builtinImage(img);
      const url = img?.storageId ? imageUrls[img.storageId] : undefined;
      if (!url) return null;
      const res = await fetch(url);
      return res.ok ? await res.blob() : null;
    }).then((e) => {
      if (gone) { e.dispose(); return; }
      made = e;
      editor.measure = e.measureText;
      setEngine(e);
    }).catch(() => {});
    return () => {
      gone = true;
      setEngine(null);
      made?.dispose();
    };
  }, [doc, imageUrls, editor]);

  return (
    <div className="de-public">
      <header className="de-public__bar">
        <div className="de-public__brand">
          <BrandMark />
          <div className="de-public__title">
            <strong>{doc.name}</strong>
            <span>{say(access === 'edit' ? 'guestBadgeEdit' : access === 'comment' ? 'guestBadgeComment' : 'shareReadOnlyBadge')}</span>
          </div>
        </div>
        {pages.length > 1 && (
          <select
            className="de-public__pages"
            aria-label={say('page')}
            value={pageId}
            onChange={(e) => editor.openPage(e.target.value)}
          >
            {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <div className="de-public__actions">
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => editor.zoomToFit()}>
            <Maximize2 size={14} />
            <span>{Math.round(zoom * 100)}%</span>
          </button>
          <div className="de-public__modes" role="group" aria-label={say('shareModes')}>
            <button type="button" {...mode(inspecting && !playing)} onClick={() => { setShowInspect(!inspecting); setDraft(null); editor.set({ tool: 'select' }); }}>
              <Code2 size={14} />
              <span>{say('inspectTitle')}</span>
            </button>
            {comments && (
              <button type="button" {...mode(commenting && !playing)} disabled={!engine} onClick={() => { setDraft(null); editor.set({ tool: commenting ? 'select' : 'comment' }); }}>
                <MessageSquare size={14} />
                <span>{say('guestComment')}</span>
              </button>
            )}
            <button type="button" {...mode(playing)} disabled={!engine} onClick={() => setPlaying(true)}>
              <Play size={14} />
              <span>{say('protoPlay')}</span>
            </button>
          </div>
          {access !== 'view' && !visitor && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={onSignIn}>
              <LogIn size={14} />
              <span>{say(access === 'edit' ? 'guestSignInEdit' : 'guestSignInComment')}</span>
            </button>
          )}
          {access === 'edit' && visitor && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={onEdit}>
              <Pencil size={14} />
              <span>{say('guestEdit')}</span>
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenApp}>
            <ExternalLink size={14} />
            <span>{say('shareOpenInBeruang')}</span>
          </button>
        </div>
      </header>

      <div className="de-public__body" data-inspect={inspecting || commenting || undefined}>
        <main className="de-stage">
          {engine ? (
            <>
              <DesignCanvas
                editor={editor}
                engine={engine}
                label={say('canvas')}
                onContextMenu={() => {}}
                onDropFiles={() => {}}
                onCommentAt={comments ? setDraft : undefined}
              />
              {comments && <DesignComments editor={editor} api={comments} draftAt={draft} onDraftDone={noDraft} onNotice={onNotice} list={commenting ? commentList : null} />}
            </>
          ) : (
            <div className="de-wait" role="status">{say('shareLoading')}</div>
          )}
        </main>
        {commenting && (
          <aside className="de-side de-side--right de-public__inspect" aria-label={say('commentsTitle')}>
            <h2 className="de-props__title">{say('commentsTitle')}</h2>
            <div ref={setCommentList} />
          </aside>
        )}
        {inspecting && (
          <aside className="de-side de-side--right de-public__inspect" aria-label={say('inspectTitle')}>
            <InspectPanel actions={actions} onNotice={onNotice} />
          </aside>
        )}
      </div>

      {playing && engine && (
        <PrototypePlayer
          doc={doc}
          pageId={pageId}
          engine={engine}
          device={device}
          onDevice={setDevice}
          onClose={() => setPlaying(false)}
        />
      )}
    </div>
  );
}
