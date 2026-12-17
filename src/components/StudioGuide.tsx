import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, GripVertical, X } from 'lucide-react';
import type { ViewMode } from '../types/workspace';
import { BrandMark } from './BrandMark';
import { ViewIcon } from './ViewIcon';

export const views = [
  { id: 'canvas', label: 'Canvas', hint: 'Drag the dotted grip to move a card. Drag empty paper to move around.' },
  { id: 'moodboard', label: 'Board', hint: 'Add a photo or palette here, or collect links from your canvas.' },
  { id: 'notes', label: 'Notes', hint: 'Choose New to write a note. Pin it to the canvas to keep it in sight.' },
  { id: 'todos', label: 'Tasks', hint: 'Add a task, then open the options to set a deadline or link a note.' },
  { id: 'commonplace', label: 'Quotes', hint: 'Choose New entry to save a passage or idea with its source.' },
  { id: 'connections', label: 'Map', hint: 'Pick two items and choose Link. Select a name on the map to open its view.' },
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
      <button type="button" className="tip-guide" onClick={onGuide}>Guide</button>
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
          <h2 id="guide-title">Studio guide</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close guide">
            <X size={19} />
          </button>
        </header>
        <p className="muted-hint">
          Each space holds one project. Choose a view below to explore it. Your changes save automatically.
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
          <strong>On the canvas</strong> Choose Sticky to start a card. On phones, open Add first.
          Pinch or use + and − to zoom. Use Fit board beside the zoom controls to find your work.
        </p>
      </div>
    </dialog>
  );
}
