import { useEffect, useRef, useState } from 'react';
import type { Actions } from '../actions';
import type { StockPhoto, StockSearch } from '../cloud';
import type { DesignImage } from '../model/types';
import { useSay } from '../strings';
import { friendlyError } from '../../utils/friendlyError';
import { focusCanvas } from './controls';

export interface PhotoSource { search?: StockSearch; addImage: (file: File) => Promise<DesignImage | null> }

/** Reads a picture through an <img>, which the page's security rules allow, and hands it over as a file. */
async function fileOf(photo: StockPhoto): Promise<File> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  img.src = photo.image;
  await img.decode();
  const most = 2400 / Math.max(img.naturalWidth, img.naturalHeight, 2400);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * most));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * most));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, /\.png$/i.test(photo.image) ? 'image/png' : 'image/jpeg', 0.92));
  if (!blob) throw new Error('no-photo');
  return new File([blob], `${photo.title.slice(0, 80) || 'Photo'}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: blob.type });
}

const START = ['texture', 'nature', 'coffee', 'batik', 'city', 'food'];

/** Free photos with an open license. Whoever took one stays with it, all the way into the export. */
export function StockPhotos({ actions, source, query, onQuery, onNotice, readOnly }: { actions: Actions; source?: PhotoSource; query: string; onQuery: (q: string) => void; onNotice?: (text: string) => void; readOnly?: boolean }) {
  const say = useSay();
  const [found, setFound] = useState<{ words: string; photos: StockPhoto[]; more: boolean; page: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const search = source?.search;
  const words = query.trim();
  const latest = useRef('');
  const look = async (page: number) => {
    if (!search || !words) return;
    latest.current = words;
    setBusy(true);
    setProblem(null);
    try {
      const next = await search(words, page);
      if (latest.current !== words) return;
      setFound((old) => ({ words, page, more: next.more, photos: page && old ? [...old.photos, ...next.photos.filter((p) => !old.photos.some((q) => q.id === p.id))] : next.photos }));
    } catch (e) {
      if (latest.current === words) setProblem(friendlyError(e, say('photosFailed')));
    } finally {
      if (latest.current === words) setBusy(false);
    }
  };
  const run = useRef(look);
  run.current = look;
  useEffect(() => {
    if (!words) { latest.current = ''; setFound(null); setProblem(null); setBusy(false); return; }
    // Waits until the typing stops, so half words aren't looked up.
    const timer = window.setTimeout(() => void run.current(0), 700);
    return () => window.clearTimeout(timer);
  }, [words]);
  const add = async (photo: StockPhoto) => {
    if (!source || adding) return;
    setAdding(photo.id);
    try {
      const image = await source.addImage(await fileOf(photo));
      if (!image) throw new Error('no-photo');
      const { title, by, license, licenseUrl, source: page } = photo;
      actions.addImages([{ ...image, name: title || image.name, credit: { title, by, license, licenseUrl, source: page } }]);
      focusCanvas();
    } catch (e) { onNotice?.(friendlyError(e, say('photoAddFailed'))); } finally { setAdding(null); }
  };
  if (!search) return <div className="de-library"><p className="de-hint">{say('photosSignIn')}</p></div>;
  return (
    <div className="de-library" aria-busy={busy}>
      {!words && (
        <>
          <p className="de-hint">{say('photosStart')}</p>
          <div className="de-pills">{START.map((w) => <button key={w} type="button" onClick={() => onQuery(w)}>{w}</button>)}</div>
        </>
      )}
      {problem && <p className="de-hint" role="alert">{problem} <button type="button" className="de-link" onClick={() => void look(0)}>{say('retry')}</button></p>}
      {busy && !found && <p className="de-hint" role="status">{say('loading')}</p>}
      {found && !busy && !found.photos.length && !problem && <p className="de-hint" role="status">{say('nothingFound')}</p>}
      <ul className="de-photos">
        {found?.photos.map((p) => (
          <li key={p.id} data-busy={adding === p.id || undefined}>
            <button type="button" disabled={readOnly || !!adding} aria-label={say('photoAdd', { name: p.title, by: p.by })} onClick={() => void add(p)}>
              <img src={p.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} style={{ aspectRatio: `${p.width} / ${p.height}` }} />
            </button>
            <a href={p.source} target="_blank" rel="noopener noreferrer" title={`${p.title} · ${p.by}`}>{p.by} · {p.license}</a>
          </li>
        ))}
      </ul>
      {found?.more && !busy && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => void look(found.page + 1)}>{say('photosMore')}</button>}
      {found && <p className="de-hint">{say('photosHint')}</p>}
    </div>
  );
}
