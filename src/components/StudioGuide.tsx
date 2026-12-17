import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, GripVertical, X } from 'lucide-react';
import type { ViewMode } from '../types/workspace';
import { BrandMark } from './BrandMark';
import { ViewIcon } from './ViewIcon';

export const views = [
  { id: 'canvas', label: 'Canvas', hint: 'Put stickies, photos and links anywhere. Drag a card to move it.' },
  { id: 'moodboard', label: 'Board', hint: 'Collect photos, colors and links in one place. Paste or drop them in.' },
  { id: 'notes', label: 'Notes', hint: 'Write, or make a checklist. Press Enter for the next item.' },
  { id: 'todos', label: 'Tasks', hint: 'Type a task and press Add. Tap Today or Tomorrow to set when it’s due.' },
  { id: 'commonplace', label: 'Quotes', hint: 'Keep quotes and thoughts you want to remember. The source is optional.' },
  { id: 'connections', label: 'Map', hint: 'See how your notes, tasks and cards belong together. Tap one to open it.' },
] as const;

const tipKey = 'beruang:studio-tips-dismissed';

export function StudioTip({ view, onGuide }: { view: ViewMode; onGuide: () => void }) {
  const [visible, setVisible] = React.useState(() => {
    try { return localStorage.getItem(tipKey) !== 'yes'; }
    catch { return true; }
  });
  if (!visible) return null;
  const dismiss = () => {
    setVisible(false);
    try { localStorage.setItem(tipKey, 'yes'); }
    catch { /* Private browsing can disable persistence. */ }
  };
  return (
    <aside className="studio-tip" aria-label="Getting started">
      {view === 'canvas' && <GripVertical size={18} aria-hidden="true" />}
      <span>{views.find((item) => item.id === view)?.hint}</span>
      <button type="button" className="tip-guide" onClick={onGuide}>How it works</button>
      <button type="button" className="icon-btn" aria-label="Dismiss tips" onClick={dismiss}>
        <X size={16} />
      </button>
    </aside>
  );
}

interface GuideProps {
  view: ViewMode;
  onChoose: (view: ViewMode) => void;
  onClose: () => void;
}

export function StudioGuide({ view, onChoose, onClose }: GuideProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="studio-guide"
      ref={dialog}
      aria-labelledby="guide-title"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="guide-body">
        <header>
          <BrandMark compact />
          <h2 id="guide-title">How it works</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close guide">
            <X size={19} />
          </button>
        </header>
        <p className="muted-hint">
          A space holds everything about one thing, like work or a trip. Inside it you get six ways to keep things. Everything saves by itself.
        </p>
        <div className="guide-list">
          {views.map(({ id, label, hint }) => (
            <button
              key={id}
              type="button"
              aria-current={id === view ? 'page' : undefined}
              onClick={() => onChoose(id)}
            >
              <ViewIcon view={id} />
              <span><strong>{label}</strong>{hint}</span>
              <ArrowUpRight size={16} />
            </button>
          ))}
        </div>
        <p className="guide-extra">
          <strong>Good to know</strong> Use Find or add (Ctrl K) to search every space or save something
          quickly. Deleted something by mistake? Press Undo in the message that appears. Lost on the
          canvas? Press the arrows button next to the zoom controls to see every card.
        </p>
      </div>
    </dialog>
  );
}
