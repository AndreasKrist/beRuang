import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/translations';
import type { TargetSize } from '../model/resizeCopies';
import { findSizes, SIZE_GROUPS, type FrameSize } from '../model/sizes';
import { useSay } from '../strings';
import { IconButton } from './controls';
import { GROUP_NAMES } from './SizePicker';

/** Picks the sizes a design should also exist in. */
export default function ResizeDialog({ name, width, height, onResize, onClose }: { name: string; width: number; height: number; onResize: (sizes: TargetSize[]) => void; onClose: () => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<FrameSize[]>([]);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const nameOf = (s: FrameSize) => (lang === 'id' ? s.idn : s.en);
  // The size it already has makes no sense as a copy.
  const found = findSizes(query).filter((s) => s.width !== Math.round(width) || s.height !== Math.round(height));
  return createPortal(
    <dialog ref={box} className="new-design" aria-labelledby="resize-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="new-design__box">
        <header>
          <h2 id="resize-title">{say('resizeTitle', { name })}</h2>
          <button type="button" className="btn btn--primary btn--sm" disabled={!picked.length} onClick={() => onResize(picked.map((s) => ({ name: nameOf(s), width: s.width, height: s.height })))}>{say('resizeMake', { count: picked.length })}</button>
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
        </header>
        <p className="de-hint">{say('resizeHint')}</p>
        <input type="search" className="de-hex" aria-label={say('sizeSearch')} placeholder={say('sizeSearch')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="new-design__body">
          {!found.length && <p className="de-hint">{say('sizeNone')}</p>}
          {SIZE_GROUPS.map((group) => {
            const list = found.filter((s) => s.group === group);
            return list.length > 0 && (
              <fieldset key={group} className="de-size-checks">
                <legend>{say(GROUP_NAMES[group])}</legend>
                {list.map((s) => (
                  <label key={s.id} className="de-check">
                    <input type="checkbox" checked={picked.includes(s)} onChange={() => setPicked(picked.includes(s) ? picked.filter((p) => p !== s) : [...picked, s])} />
                    <span>{nameOf(s)} <small>{s.width} × {s.height}</small></span>
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
