import { ImageIcon, ImageOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Actions } from '../actions';
import { useLanguage } from '../../i18n/translations';
import type { PhotoFilter, StockPhoto, StockSearch } from '../cloud';
import { englishWords } from '../model/icons';
import { hasColor, PHOTO_COLORS, type PhotoColor } from '../model/photoColors';
import type { DesignImage, Point } from '../model/types';
import { useSay, type StringKey } from '../strings';
import { friendlyError } from '../../utils/friendlyError';
import { focusCanvas, SelectField } from './controls';
import { PHOTO_DRAG } from './DesignCanvas';
import { useKept } from './kept';
import { Replacing } from './Library';
import { photoQueue, TRIES } from './photoQueue';

export interface PhotoSource { search?: StockSearch; addImage: (file: File) => Promise<DesignImage | null> }

/** Reads a picture through an <img>, which the page's security rules allow, and hands it over as a file. */
async function fileOf(photo: StockPhoto): Promise<File> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.referrerPolicy = 'no-referrer';
  // It takes its turn as well, before the small ones that still wait.
  await new Promise<void>((there, gone) => {
    photoQueue.add((done) => {
      img.onload = () => { done(true); there(); };
      img.onerror = () => { done(false); gone(new Error('no-photo')); };
      img.src = photo.image;
    }, true);
  });
  const most = 2400 / Math.max(img.naturalWidth, img.naturalHeight, 2400);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * most));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * most));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, /\.png$/i.test(photo.image) ? 'image/png' : 'image/jpeg', 0.92));
  if (!blob) throw new Error('no-photo');
  return new File([blob], `${photo.title.slice(0, 80) || 'Photo'}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { type: blob.type });
}

/** A small picture that waits its turn, and says so when it can't be shown. */
function Thumb({ photo, onSeen }: { photo: StockPhoto; /** Gets a few pixels of it, for a filter that has to look. */ onSeen?: (pixels: ArrayLike<number>) => void }) {
  const say = useSay();
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [tries, setTries] = useState(0);
  const [stage, setStage] = useState<'waiting' | 'loading' | 'there' | 'failed'>('waiting');
  const report = useRef<(ok: boolean) => void>(() => {});
  useEffect(() => {
    // Only what is about to be seen is asked for.
    const watch = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) { setNear(true); watch.disconnect(); } }, { rootMargin: '300px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near || tries >= TRIES) return;
    setStage('waiting');
    return photoQueue.add((done) => { report.current = done; setStage('loading'); });
  }, [near, tries]);
  return (
    <span ref={box} className="de-thumb" data-stage={stage} style={{ aspectRatio: `${photo.width} / ${photo.height}` }}>
      {(stage === 'loading' || stage === 'there') && (
        <img
          key={tries} src={photo.thumb} alt="" referrerPolicy="no-referrer" draggable={false}
          crossOrigin={onSeen ? 'anonymous' : undefined}
          onLoad={(e) => {
            report.current(true);
            setStage('there');
            if (!onSeen) return;
            const c = document.createElement('canvas');
            [c.width, c.height] = [24, 24];
            const pen = c.getContext('2d', { willReadFrequently: true })!;
            try { pen.drawImage(e.currentTarget, 0, 0, 24, 24); onSeen(pen.getImageData(0, 0, 24, 24).data); } catch { /* It may not be looked at: then it stays. */ }
          }}
          onError={() => { report.current(false); setStage(tries + 1 < TRIES ? 'waiting' : 'failed'); setTries(tries + 1); }}
        />
      )}
      {stage !== 'there' && <span className="de-thumb__empty">{stage === 'failed' ? <><ImageOff size={16} aria-hidden="true" /><small>{say('photoNoPreview')}</small></> : <ImageIcon size={16} aria-hidden="true" />}</span>}
    </span>
  );
}

const START = ['texture', 'nature', 'coffee', 'batik', 'city', 'food'];

/** Free photos with an open license. Whoever took one stays with it, all the way into the export. */
export function StockPhotos({ actions, source, query, onQuery, onNotice, readOnly }: { actions: Actions; source?: PhotoSource; query: string; onQuery: (q: string) => void; onNotice?: (text: string) => void; readOnly?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [found, setFound] = useKept<{ key: string; words: string; photos: StockPhoto[]; next: number | null } | null>(actions, 'photos-found', null);
  const [filter, setFilter] = useKept<PhotoFilter>(actions, 'photos-filter', { source: 'modern' });
  const [open, setOpen] = useKept(actions, 'photos-filter-open', false);
  /** Photos that were looked at and don't have the color. */
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const search = source?.search;
  const words = query.trim();
  // The files are named in English, whatever people type.
  const asked = lang === 'id' ? words.toLowerCase().split(/\s+/).map((w) => englishWords(w)[0] ?? w).join(' ') : words;
  const key = JSON.stringify([asked, filter]);
  const latest = useRef(key);
  latest.current = key;
  const now = found?.key === key ? found : null;
  const look = async (from: number) => {
    if (!search || !words) return;
    setBusy(true);
    setProblem(null);
    try {
      const next = await search(asked, from, filter);
      // Only an answer to what is asked now counts; a slow one to an older question comes too late.
      if (latest.current !== key) return;
      const old = from && actions.kept.get('photos-found') as typeof found;
      setFound({ key, words, next: next.next, photos: old && old.key === key ? [...old.photos, ...next.photos.filter((p) => !old.photos.some((q) => q.id === p.id))] : next.photos });
    } catch (e) {
      if (latest.current === key) setProblem(friendlyError(e, say('photosFailed')));
    } finally {
      if (latest.current === key) setBusy(false);
    }
  };
  const run = useRef(look);
  run.current = look;
  const had = useRef(!!now);
  had.current = !!now;
  useEffect(() => {
    setOff(new Set());
    setProblem(null);
    setBusy(false);
    if (!words || had.current) return;
    // Waits until the typing stops, so half words aren't looked up.
    const timer = window.setTimeout(() => void run.current(0), 700);
    return () => window.clearTimeout(timer);
  }, [key, words]);
  const color = filter.color as PhotoColor | undefined;
  const shown = now?.photos.filter((p) => !off.has(p.id)) ?? [];
  // Colors are looked for here, so what drops out is made up for as it goes.
  const short = !!color && !busy && !problem && !!now && now.next !== null && shown.length < 24 && now.photos.length < 200;
  useEffect(() => { if (short) void run.current(now!.next!); }, [short]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = (to: Partial<PhotoFilter>) => setFilter({ ...filter, ...to });
  const set = (['orientation', 'people', 'color'] as const).filter((k) => filter[k]).length + (filter.known ? 1 : 0);
  const add = async (photo: StockPhoto, at?: Point, into: string | null = null) => {
    if (!source || adding) return;
    setAdding(photo.id);
    try {
      const image = await source.addImage(await fileOf(photo));
      if (!image) throw new Error('no-photo');
      const { title, by, license, licenseUrl, source: page } = photo;
      actions.addImages([{ ...image, name: title || image.name, credit: { title, by, license, licenseUrl, source: page } }], at, into);
      focusCanvas();
    } catch (e) { onNotice?.(friendlyError(e, say('photoAddFailed'))); } finally { setAdding(null); }
  };
  if (!search) return <div className="de-library"><p className="de-hint">{say('photosSignIn')}</p></div>;
  return (
    <div className="de-library" aria-busy={busy}>
      <Replacing actions={actions} />
      <div className="de-pills" role="group" aria-label={say('photosFrom')}>
        {(['modern', 'commons'] as const).map((s) => <button key={s} type="button" aria-pressed={filter.source === s} onClick={() => change({ source: s })}>{say(s === 'modern' ? 'photosModern' : 'photosCommons')}</button>)}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{set ? say('photoFiltersOn', { count: set }) : say('photoFilters')}</button>
      </div>
      {open && (
        <div className="de-photo-filter" role="group" aria-label={say('photoFilters')}>
          <SelectField label={say('photoPeople')} value={filter.people ?? 'any'} onChange={(v) => change({ people: v === 'any' ? undefined : v as 'with' })} options={[{ value: 'any', label: say('photoPeopleAny') }, { value: 'with', label: say('photoPeopleWith') }, { value: 'without', label: say('photoPeopleWithout') }]} />
          <SelectField label={say('photoShape')} value={filter.orientation ?? 'any'} onChange={(v) => change({ orientation: v === 'any' ? undefined : v as 'portrait' })} options={[{ value: 'any', label: say('photoShapeAny') }, { value: 'landscape', label: say('photoLandscape') }, { value: 'portrait', label: say('photoPortrait') }, { value: 'square', label: say('photoSquare') }]} />
          <div className="de-photo-colors" role="group" aria-label={say('photoColor')}>
            {(Object.keys(PHOTO_COLORS) as PhotoColor[]).map((c) => <button key={c} type="button" className="de-chip" aria-label={say(`pc${c[0].toUpperCase()}${c.slice(1)}` as StringKey)} title={say(`pc${c[0].toUpperCase()}${c.slice(1)}` as StringKey)} aria-pressed={color === c} style={{ background: PHOTO_COLORS[c] }} onClick={() => change({ color: color === c ? undefined : c })} />)}
          </div>
          {filter.source === 'commons' && <label className="de-check"><input type="checkbox" checked={!!filter.known} onChange={(e) => change({ known: e.target.checked || undefined })} />{say('photoKnown')}</label>}
        </div>
      )}
      {!words && (
        <>
          <p className="de-hint">{say('photosStart')}</p>
          <div className="de-pills">{START.map((w) => <button key={w} type="button" onClick={() => onQuery(w)}>{w}</button>)}</div>
        </>
      )}
      {words && problem && <p className="de-hint" role="alert">{problem} <button type="button" className="de-link" onClick={() => void look(now?.next ?? 0)}>{say('retry')}</button></p>}
      {words && !now && !problem && <p className="de-hint" role="status">{say('searchingPhotos')}</p>}
      {now && !busy && !shown.length && !problem && <p className="de-hint" role="status">{say(set || filter.source === 'modern' ? 'photosNoneHere' : 'nothingFound')}{filter.source === 'modern' && <> <button type="button" className="de-link" onClick={() => change({ source: 'commons' })}>{say('photosTryAll')}</button></>}</p>}
      <ul className="de-photos">
        {shown.map((p) => (
          <li key={p.id} data-busy={adding === p.id || undefined}>
            <button
              type="button" disabled={readOnly || !!adding} aria-label={say('photoAdd', { name: p.title, by: p.by })} onClick={() => void add(p)}
              draggable={!readOnly}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData(PHOTO_DRAG, p.id); actions.dropPhoto = (at, into) => { void add(p, at, into); }; }}
              onDragEnd={() => { actions.dropPhoto = null; }}
            >
              <Thumb key={color ?? ''} photo={p} onSeen={color ? (pixels) => { if (!hasColor(pixels, color)) setOff((was) => new Set([...was, p.id])); } : undefined} />
            </button>
            <a href={p.source} target="_blank" rel="noopener noreferrer" title={`${p.title} · ${p.by}`}>{p.by} · {p.license}</a>
          </li>
        ))}
      </ul>
      {now && now.next !== null && !busy && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => void look(now.next!)}>{say('photosMore')}</button>}
      {now && busy && <p className="de-hint" role="status">{say('searchingPhotos')}</p>}
      {shown.length > 0 && <p className="de-hint">{say('photosHint')}</p>}
    </div>
  );
}
