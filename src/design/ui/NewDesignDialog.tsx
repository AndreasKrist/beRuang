import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import type { GalleryEntry } from '../gallery';
import { useSay } from '../strings';
import { IconButton } from './controls';
import { SizePicker } from './SizePicker';
import { TemplateGallery } from './TemplateGallery';

type Tab = 'templates' | 'sizes' | 'mine' | 'kit';

/** Everything a design can start from: nothing at all, a size, a template of ours or one of your own. */
export default function NewDesignDialog({ start = 'templates', disabled, onBlank, onSize, onTemplate, mine, kit, onClose }: {
  start?: Tab; disabled?: boolean; onBlank: () => void; onSize: (name: string, width: number, height: number) => void; onTemplate: (entry: GalleryEntry) => void;
  mine: ReactNode; kit: ReactNode; onClose: () => void;
}) {
  const say = useSay();
  const [tab, setTab] = useState<Tab>(start);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const tabs = [['templates', 'templates'], ['sizes', 'framePresets'], ['mine', 'myTemplates'], ['kit', 'starterKit']] as const;
  return createPortal(
    <dialog ref={box} className="new-design" aria-labelledby="new-design-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="new-design__box">
        <header>
          <h2 id="new-design-title">{say('newDesign')}</h2>
          <button type="button" className="btn btn--primary btn--sm" disabled={disabled} autoFocus onClick={onBlank}><Plus size={16} /><span>{say('blankDesign')}</span></button>
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
        </header>
        <div className="de-pills" role="group" aria-label={say('startFromTemplate')}>
          {tabs.map(([id, key]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{say(key)}</button>)}
        </div>
        <div className="new-design__body">
          {tab === 'templates' && (
            <>
              <input type="search" className="de-hex" aria-label={say('searchTemplates')} placeholder={say('searchTemplates')} value={query} onChange={(e) => setQuery(e.target.value)} />
              <TemplateGallery query={query} disabled={disabled} onPick={onTemplate} />
            </>
          )}
          {tab === 'sizes' && <SizePicker disabled={disabled} onPick={onSize} />}
          {tab === 'mine' && mine}
          {tab === 'kit' && kit}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
