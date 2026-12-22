import { builtinImage } from './builtins';
import React, { useEffect, useMemo, useState } from 'react';
import { Code2, ExternalLink, Maximize2, Play } from 'lucide-react';
import { useStore } from 'zustand';
import { BrandMark } from '../components/BrandMark';
import { cleanConvexArgs, queryConvexOverHttp } from '../utils/convexHttpFallback';
import '../styles/design.css';
import { Actions } from './actions';
import { Editor } from './editorStore';
import { Engine } from './engine/engine';
import { parseDocument } from './model/document';
import type { DesignDocument } from './model/types';
import { useSay } from './strings';
import { DesignCanvas } from './ui/DesignCanvas';
import { InspectPanel } from './ui/InspectPanel';
import type { PreviewDevice } from './ui/PrototypePanel';
import { PrototypePlayer } from './ui/PrototypePlayer';

interface SharedPayload {
  name: string;
  mode: 'design' | 'prototype';
  updatedAt: number;
  parts: string[];
  imageUrls: Record<string, string>;
}

interface Props {
  token: string;
  onOpenApp: () => void;
}

export default function PublicDesignSharePage({ token, onOpenApp }: Props) {
  const say = useSay();
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<{ doc: DesignDocument; mode: 'design' | 'prototype'; imageUrls: Record<string, string> } | null>(null);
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
          const parsed = parseDocument(JSON.parse(res.value.parts.join('')));
          setPayload({ doc: parsed, mode: res.value.mode, imageUrls: res.value.imageUrls ?? {} });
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
  }, [token]);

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

  return (
    <>
      <SharedViewer
        doc={payload.doc}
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
  initialMode,
  imageUrls,
  onOpenApp,
  onNotice,
}: {
  doc: DesignDocument;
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
  const zoom = useStore(editor.store, (s) => s.camera.zoom);
  const pageId = useStore(editor.store, (s) => s.pageId);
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
            <span>{say('shareReadOnlyBadge')}</span>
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
          <button
            type="button"
            className={`btn btn--sm ${showInspect ? 'btn--primary' : 'btn--secondary'}`}
            onClick={() => setShowInspect((v) => !v)}
          >
            <Code2 size={14} />
            <span>{say('inspectTitle')}</span>
          </button>
          <button type="button" className="btn btn--primary btn--sm" disabled={!engine} onClick={() => setPlaying(true)}>
            <Play size={14} />
            <span>{say('protoPlay')}</span>
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onOpenApp}>
            <ExternalLink size={14} />
            <span>{say('shareOpenInBeruang')}</span>
          </button>
        </div>
      </header>

      <div className="de-public__body" data-inspect={showInspect || undefined}>
        <main className="de-stage">
          {engine ? (
            <DesignCanvas
              editor={editor}
              engine={engine}
              label={say('canvas')}
              onContextMenu={() => {}}
              onDropFiles={() => {}}
            />
          ) : (
            <div className="de-wait" role="status">{say('loading')}</div>
          )}
        </main>
        {showInspect && (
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
