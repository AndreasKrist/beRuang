import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { Editor } from '../editorStore';
import { useSay } from '../strings';

const initials = (name: string): string => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? '').join('').toUpperCase() || '?';

/** The mice of the others, with their names. They glide between the places they are told, a few times a second. */
export function PeerCursors({ editor }: { editor: Editor }) {
  const peers = useStore(editor.store, (s) => s.peers);
  const pageId = useStore(editor.store, (s) => s.pageId);
  const camera = useStore(editor.store, (s) => s.camera);
  // While we move the view ourselves, their mice have to stick to the design instead of gliding after it.
  const last = useRef(camera);
  const still = last.current === camera;
  useEffect(() => { last.current = camera; }, [camera]);
  return (
    <div className="de-peers" aria-hidden="true">
      {peers.filter((p) => p.pageId === pageId && p.cursor.length === 2).map((p) => (
        <div key={p.clientId} className="de-peer" data-still={still || undefined} style={{ transform: `translate(${(p.cursor[0] - camera.x) * camera.zoom}px, ${(p.cursor[1] - camera.y) * camera.zoom}px)`, color: p.color }}>
          <svg width="16" height="18" viewBox="0 0 16 18"><path d="M1 1l5.2 15 2.6-6.4L15 7z" fill="currentColor" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></svg>
          <span style={{ background: p.color }}>{p.name}</span>
        </div>
      ))}
    </div>
  );
}

/** Who else has this design open. A click takes you to where they are. */
export function PeopleHere({ editor }: { editor: Editor }) {
  const say = useSay();
  const peers = useStore(editor.store, (s) => s.peers);
  const [news, setNews] = useState('');
  const known = useRef(new Map<string, string>());
  useEffect(() => {
    const now = new Map(peers.map((p) => [p.clientId, p.name]));
    const came = [...now].find(([id]) => !known.current.has(id));
    const left = [...known.current].find(([id]) => !now.has(id));
    if (came) setNews(say('peerCame', { name: came[1] })); else if (left) setNews(say('peerLeft', { name: left[1] }));
    known.current = now;
  }, [peers]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (id: string) => {
    const p = editor.state.peers.find((k) => k.clientId === id);
    if (!p || !editor.state.doc.pages[p.pageId]) return;
    editor.openPage(p.pageId);
    const { camera: c, viewport: v } = editor.state;
    if (p.cursor.length === 2) editor.set({ camera: { ...c, x: p.cursor[0] - v.width / 2 / c.zoom, y: p.cursor[1] - v.height / 2 / c.zoom } });
  };
  return (
    <>
      <p className="sr-only" role="status">{news}</p>
      {peers.length > 0 && (
        <ul className="de-people" aria-label={say('peopleHere')}>
          {peers.slice(0, 4).map((p) => <li key={p.clientId}><button type="button" style={{ background: p.color }} title={say('peerGo', { name: p.name })} aria-label={say('peerGo', { name: p.name })} onClick={() => go(p.clientId)}>{initials(p.name)}</button></li>)}
          {peers.length > 4 && <li><span title={peers.slice(4).map((p) => p.name).join(', ')}>+{peers.length - 4}</span></li>}
        </ul>
      )}
    </>
  );
}
