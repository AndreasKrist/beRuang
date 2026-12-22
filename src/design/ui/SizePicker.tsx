import { useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import { findSizes, SIZE_GROUPS, type SizeGroup } from '../model/sizes';
import type { PrintSettings } from '../model/types';
import { NEW_PRINT } from '../model/units';
import { useSay, type StringKey } from '../strings';

export const GROUP_NAMES: Record<SizeGroup, StringKey> = {
  social: 'sgSocial', cover: 'sgCover', print: 'sgPrint', slides: 'sgSlides', screen: 'sgScreen', wallpaper: 'sgWallpaper', shop: 'sgShop',
};

/** Ready-made sizes by where they are for, with a search that knows both languages. */
export function SizePicker({ onPick, disabled, folded }: { onPick: (name: string, width: number, height: number, print?: PrintSettings) => void; disabled?: boolean; /** Groups start closed, for a narrow panel. */ folded?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [query, setQuery] = useState('');
  const found = findSizes(query);
  return (
    <div className="de-sizes">
      <input type="search" className="de-hex" aria-label={say('sizeSearch')} placeholder={say('sizeSearch')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {!found.length && <p className="de-hint">{say('sizeNone')}</p>}
      {SIZE_GROUPS.map((group) => {
        const list = found.filter((s) => s.group === group);
        return list.length > 0 && (
          <details key={`${group}${!!query}`} open={!folded || !!query || group === 'social'}>
            <summary>{say(GROUP_NAMES[group])}</summary>
            <ul className="de-presets">
              {list.map((s) => {
                const name = lang === 'id' ? s.idn : s.en;
                return (
                  <li key={s.id}>
                    <button type="button" disabled={disabled} title={s.source ? say('sizeSource') : undefined} onClick={() => onPick(name, s.width, s.height, s.mm ? NEW_PRINT : undefined)}>
                      <span>{name}</span><small>{s.mm ? `${s.mm[0]} × ${s.mm[1]} mm` : `${s.width} × ${s.height}`}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
