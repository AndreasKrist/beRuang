import { Copy, ExternalLink, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import { friendlyError } from '../../utils/friendlyError';
import { safeHttpUrl } from '../../utils/safeUrl';
import { sizeText } from '../exportAll';
import type { ExportsApi, SavedExport } from '../files';
import { useSay } from '../strings';
import { IconButton, Section } from './controls';

/** Exports that are kept with the design. Anyone with the link of one can open it. */
export function SavedExports({ api, onNotice, version = 0, readOnly }: { api: ExportsApi; onNotice: (text: string) => void; /** Goes up when something was added. */ version?: number; readOnly?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [list, setList] = useState<SavedExport[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    api.list().then((l) => { if (live) setList(l); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [api, version, attempt]);
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => onNotice(say('exportLinkCopied')), () => onNotice(say('copyFailed')));
  const remove = async (e: SavedExport) => {
    try { await api.remove(e.id); setList((l) => l?.filter((x) => x.id !== e.id) ?? null); } catch (err) { onNotice(friendlyError(err, say('exportFailed'))); }
  };
  return (
    <div className="de-library">
      <Section title={say('savedExports')}>
        <p className="de-hint">{say('savedExportsHint')}</p>
        {failed && <p className="de-hint" role="alert">{say('libraryLoadFailed')} <button type="button" className="de-link" onClick={() => setAttempt(attempt + 1)}>{say('tryAgain')}</button></p>}
        {!list && !failed && <p className="de-hint" role="status">{say('loadingPlain')}</p>}
        {list && !list.length && <p className="de-hint">{say('savedExportsNone')}</p>}
        <ul className="de-exports">
          {list?.map((e) => (
            <li key={e.id}>
              {e.format === 'pdf' ? <span className="de-exports__art">PDF</span> : <img className="de-exports__art" src={safeHttpUrl(e.url)} alt="" loading="lazy" draggable={false} />}
              <span className="de-exports__name"><strong title={e.name}>{e.name}</strong><small>{e.width ? `${e.width} × ${e.height} · ` : ''}{sizeText(e.sizeBytes, lang)}</small></span>
              <IconButton label={say('exportCopyLink', { name: e.name })} onClick={() => void copy(e.url)}><Copy size={14} /></IconButton>
              <a className="de-icon" href={safeHttpUrl(e.url)} target="_blank" rel="noopener noreferrer" aria-label={say('exportOpen', { name: e.name })} title={say('exportOpen', { name: e.name })}><ExternalLink size={14} /></a>
              {!readOnly && <IconButton label={say('exportDelete', { name: e.name })} onClick={() => void remove(e)}><Trash2 size={14} /></IconButton>}
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
