import { StudioDialog } from './StudioDialog';
import React from 'react';
import { ArrowUpRight, GripVertical, X } from 'lucide-react';
import type { ViewMode } from '../types/workspace';
import { useT } from '../i18n/translations';
import { copyText } from '../utils/clipboard';
import { syncMonitor } from '../utils/syncMonitor';
import { BrandMark } from './BrandMark';
import { ViewIcon } from './ViewIcon';

/** From what is opened most to what is opened least. */
export const views = [
  { id: 'thoughts', label: 'Thoughts', labelKey: 'nav.thoughts', hintKey: 'guide.thoughtsHint', hint: 'Catch what clicked in your head — one line, a quote with its source, or a full page.' },
  { id: 'todos', label: 'Tasks', labelKey: 'nav.tasks', hintKey: 'guide.tasksHint', hint: 'Type a task and press Add. Tap Today or Tomorrow to set when it’s due.' },
  { id: 'moodboard', label: 'Board', labelKey: 'nav.board', hintKey: 'guide.boardHint', hint: 'Collect photos, colors, font pairs, gradients and UI references in one place.' },
  { id: 'canvas', label: 'Canvas', labelKey: 'nav.canvas', hintKey: 'guide.canvasHint', hint: 'Put stickies, thoughts, photos and links anywhere — or switch to Map to see all connections.' },
  { id: 'design', label: 'Design', labelKey: 'nav.design', hintKey: 'guide.designHint', hint: 'Make posters, social posts and app screens with frames, shapes and text.' },
] as const;

const tipKey = 'beruang:studio-tips-dismissed';

export function StudioTip({ view, onGuide }: { view: ViewMode; onGuide: () => void }) {
  const tr = useT();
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
  const current = views.find((item) => item.id === view);
  return (
    <aside className="studio-tip" aria-label={tr('guide.title')}>
      {view === 'canvas' && <GripVertical size={18} aria-hidden="true" />}
      <span>{current ? tr(current.hintKey) : ''}</span>
      <button type="button" className="tip-guide" onClick={onGuide}>{tr('guide.title')}</button>
      <button type="button" className="icon-btn" aria-label={tr('common.close')} onClick={dismiss}>
        <X size={16} />
      </button>
    </aside>
  );
}

function SyncDiagnostics() {
  const tr = useT();
  const [copied, setCopied] = React.useState(false);
  React.useSyncExternalStore(syncMonitor.subscribe, syncMonitor.getVersion);
  const report = syncMonitor.summary();
  return (
    <section className="guide-sync" aria-labelledby="guide-sync-title">
      <header>
        <h3 id="guide-sync-title">{tr('guide.syncTitle')}</h3>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => void copyText(report, 'ok', (message) => setCopied(message === 'ok'))}
        >
          {copied ? tr('guide.syncCopied') : tr('guide.syncCopy')}
        </button>
      </header>
      <pre tabIndex={0}>{report}</pre>
    </section>
  );
}

interface GuideProps {
  view: ViewMode | null;
  onChoose: (view: ViewMode) => void;
  onClose: () => void;
}

export function StudioGuide({ view, onChoose, onClose }: GuideProps) {
  const tr = useT();
  const isTouch =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  return (
    <StudioDialog
      className="studio-guide"
      aria-labelledby="guide-title"
      onCancel={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="guide-body">
        <header>
          <BrandMark compact />
          <h2 id="guide-title">{tr('guide.title')}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('common.close')}>
            <X size={19} />
          </button>
        </header>
        <p className="muted-hint">
          {tr('guide.intro')}
        </p>
        <div className="guide-list">
          {views.map(({ id, labelKey, hintKey }) => (
            <button
              key={id}
              type="button"
              aria-current={view && id === view ? 'page' : undefined}
              onClick={() => onChoose(id)}
            >
              <ViewIcon view={id} />
              <span><strong>{tr(labelKey)}</strong>{tr(hintKey)}</span>
              <ArrowUpRight size={16} />
            </button>
          ))}
        </div>
        <h3 className="guide-more__title">{tr('guide.more')}</h3>
        <dl className="guide-more">
          {([['nav.home', 'guide.homeHint'], ['guide.bear', 'guide.bearHint'], ['nav.map', 'guide.mapHint'], ['guide.sharing', 'guide.sharingHint'], ['guide.together', 'guide.togetherHint']] as const).map(([name, does]) => (
            <div key={name}><dt>{tr(name)}</dt><dd>{tr(does)}</dd></div>
          ))}
        </dl>
        {!isTouch && (
          <section className="guide-keys" aria-labelledby="guide-keys-title">
            <h3 id="guide-keys-title">{tr('guide.keys')}</h3>
            <dl>
              {([['N', tr('capture.title')], ['T', tr('tasks.new')], ['/', tr('nav.findOrAdd')]]).map(([key, does]) => (
                <div key={key}><dt><kbd>{key}</kbd></dt><dd>{does}</dd></div>
              ))}
            </dl>
            <p className="muted-hint">{tr('guide.keysHint')}</p>
          </section>
        )}
        <p className="guide-extra">{tr('guide.prefix')}</p>
        <p className="guide-extra">
          <strong>{tr('guide.goodToKnow')}</strong> {isTouch ? tr('guide.extraTouch') : tr('guide.extraDesktop')}
        </p>
        {syncMonitor.debug && <SyncDiagnostics />}
      </div>
    </StudioDialog>
  );
}
