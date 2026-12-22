import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../i18n/translations';
import type { Actions } from '../actions';
import { assetUrl } from '../builtins';
import { loadTemplate, type GalleryEntry } from '../gallery';
import { BUILTIN_IMAGES } from '../model/builtinImages';
import { ELEMENT_GROUPS, findElements, type ElementGroup, type ElementShape } from '../model/elements';
import { ICON_SETS, readIcons, searchIcons, type IconEntry, type IconSet } from '../model/icons';
import { FONT_PAIRS, type FontPair } from '../model/fontPairs';
import { placeElement, placeFontPair, placeIcon, placeTexture } from '../libraryActions';
import { insertTemplate } from '../model/templates';
import { useSay, type StringKey } from '../strings';
import { focusCanvas, Section } from './controls';
import { TemplateGallery } from './TemplateGallery';

export type LibraryPart = 'templates' | 'text' | 'elements' | 'icons' | 'textures';

const GROUP_NAMES: Record<ElementGroup, StringKey> = { arrows: 'egArrows', blobs: 'egBlobs', badges: 'egBadges', dividers: 'egDividers', bubbles: 'egBubbles', frames: 'egFrames', stickers: 'egStickers' };
const TEXTURE_NAMES: Record<string, StringKey> = {
  'texture-paper': 'txPaper', 'texture-folded-paper': 'txFolded', 'texture-film-grain': 'txGrain', 'texture-grunge': 'txGrunge', 'texture-fabric': 'txFabric', 'texture-concrete': 'txConcrete', 'photo-swan-lake': 'txSwan',
};

const iconFiles = import.meta.glob<string>(['../assets/icons/*.txt', '!../assets/icons/LICENSES.txt'], { query: '?url', import: 'default', eager: true });
const loaded = new Map<IconSet, Promise<IconEntry[]>>();
/** Fetches a set once. A failed try is forgotten, so the next one can work. */
function loadIcons(set: IconSet): Promise<IconEntry[]> {
  const found = loaded.get(set) ?? fetch(iconFiles[`../assets/icons/${set}.txt`]).then(async (r) => {
    if (!r.ok) throw new Error('no-icons');
    return readIcons(await r.text());
  });
  loaded.set(set, found);
  found.catch(() => loaded.delete(set));
  return found;
}

export function Library({ part, query, actions, onNotice, readOnly }: { part: LibraryPart; query: string; actions: Actions; onNotice?: (text: string) => void; readOnly?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  if (part === 'elements') return <Elements query={query} readOnly={readOnly} onPick={(e, name) => { placeElement(actions, e, name); focusCanvas(); }} />;
  if (part === 'icons') return <Icons query={query} readOnly={readOnly} onPick={(icon, set) => { placeIcon(actions, icon, set); focusCanvas(); }} />;
  if (part === 'textures') return <Textures query={query} actions={actions} readOnly={readOnly} />;
  if (part === 'text') return <Pairs query={query} readOnly={readOnly} onPick={(pair) => { placeFontPair(actions, pair, say('pairHeading'), say('pairBody')); focusCanvas(); }} />;
  const insert = async (entry: GalleryEntry) => {
    try {
      const template = await loadTemplate(entry.id, lang);
      actions.placeFrame(template.width, template.height, (e, parentId, x, y) => insertTemplate(e, template, parentId, x, y));
      focusCanvas();
    } catch { onNotice?.(say('libraryLoadFailed')); }
  };
  return <div className="de-library"><TemplateGallery query={query} disabled={readOnly} onPick={(entry) => void insert(entry)} /></div>;
}

const pairPictures = import.meta.glob<string>('../assets/pairs/*.webp', { query: '?url', import: 'default', eager: true });
function Pairs({ query, readOnly, onPick }: { query: string; readOnly?: boolean; onPick: (pair: FontPair) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const words = query.toLowerCase().trim();
  const found = FONT_PAIRS.filter((p) => !words || `${p.en} ${p.idn} ${p.heading.family} ${p.body.family}`.toLowerCase().includes(words));
  return (
    <div className="de-library">
      <p className="de-hint">{say('pairsHint')}</p>
      {!found.length && <p className="de-hint">{say('nothingFound')}</p>}
      <ul className="de-pairs">
        {found.map((p) => {
          const name = lang === 'id' ? p.idn : p.en;
          return (
            <li key={p.id}>
              <button type="button" disabled={readOnly} onClick={() => onPick(p)}>
                <img src={pairPictures[`../assets/pairs/${p.id}.webp`]} alt="" loading="lazy" draggable={false} />
                <strong>{name}</strong><small>{p.heading.family === p.body.family ? p.heading.family : `${p.heading.family} + ${p.body.family}`}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Drawing({ element }: { element: ElementShape }) {
  const wide = element.group === 'dividers';
  return (
    <svg viewBox={wide ? '-4 -30 208 80' : '-6 -6 112 112'} aria-hidden="true">
      {element.parts.map((p, i) => <path key={i} d={p.d} fill={p.fill ?? 'none'} fillRule={p.evenOdd ? 'evenodd' : undefined} stroke={p.stroke} strokeWidth={p.width} strokeLinecap={p.round ? 'round' : undefined} strokeLinejoin="round" />)}
    </svg>
  );
}

function Elements({ query, readOnly, onPick }: { query: string; readOnly?: boolean; onPick: (e: ElementShape, name: string) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const found = useMemo(() => findElements(query), [query]);
  return (
    <div className="de-library">
      {!found.length && <p className="de-hint">{say('nothingFound')}</p>}
      {ELEMENT_GROUPS.map((group) => {
        const list = found.filter((e) => e.group === group);
        return list.length > 0 && (
          <Section key={group} title={say(GROUP_NAMES[group])}>
            <ul className={`de-tiles${group === 'dividers' ? ' de-tiles--wide' : ''}`}>
              {list.map((e) => {
                const name = lang === 'id' ? e.idn : e.en;
                return <li key={e.id}><button type="button" disabled={readOnly} title={name} aria-label={say('insertTemplate', { name })} onClick={() => onPick(e, name)}><Drawing element={e} /></button></li>;
              })}
            </ul>
          </Section>
        );
      })}
    </div>
  );
}

const PAGE = 180;
function Icons({ query, readOnly, onPick }: { query: string; readOnly?: boolean; onPick: (icon: IconEntry, set: IconSet) => void }) {
  const say = useSay();
  const [set, setSet] = useState<IconSet>('lucide');
  const [icons, setIcons] = useState<IconEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [most, setMost] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setIcons(null);
    setFailed(false);
    loadIcons(set).then((list) => { if (live) setIcons(list); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [set, attempt]);
  useEffect(() => setMost(PAGE), [query, set]);
  const found = useMemo(() => (icons ? searchIcons(icons, query, most + 1) : []), [icons, query, most]);
  const { size, line } = ICON_SETS[set];
  return (
    <div className="de-library">
      <div className="de-pills" role="group" aria-label={say('iconSet')}>
        {(Object.keys(ICON_SETS) as IconSet[]).map((s) => <button key={s} type="button" aria-pressed={set === s} onClick={() => setSet(s)}>{ICON_SETS[s].name}</button>)}
      </div>
      {failed && <p className="de-hint" role="alert">{say('libraryLoadFailed')} <button type="button" className="de-link" onClick={() => setAttempt((n) => n + 1)}>{say('tryAgain')}</button></p>}
      {!icons && !failed && <p className="de-hint" role="status">{say('loading')}</p>}
      {icons && !found.length && <p className="de-hint">{say('nothingFound')}</p>}
      <ul className="de-tiles de-tiles--icons">
        {found.slice(0, most).map((icon) => (
          <li key={icon.name}>
            <button type="button" disabled={readOnly} title={icon.name} aria-label={say('insertTemplate', { name: icon.name })} onClick={() => onPick(icon, set)}>
              <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true"><path d={icon.d} {...(line ? { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const } : { fill: 'currentColor' })} /></svg>
            </button>
          </li>
        ))}
      </ul>
      {found.length > most && <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => setMost(most + PAGE)}>{say('showMore')}</button>}
    </div>
  );
}

function Textures({ query, actions, readOnly }: { query: string; actions: Actions; readOnly?: boolean }) {
  const say = useSay();
  const [asFill, setAsFill] = useState(false);
  const words = query.trim().toLowerCase();
  const list = BUILTIN_IMAGES.filter((b) => !words || say(TEXTURE_NAMES[b.asset]).toLowerCase().includes(words));
  return (
    <div className="de-library">
      <div className="de-pills" role="group" aria-label={say('textureUse')}>
        <button type="button" aria-pressed={!asFill} onClick={() => setAsFill(false)}>{say('textureLayer')}</button>
        <button type="button" aria-pressed={asFill} onClick={() => setAsFill(true)}>{say('textureFill')}</button>
      </div>
      <p className="de-hint">{say(asFill ? 'textureFillHint' : 'textureLayerHint')}</p>
      <ul className="de-tiles de-tiles--pictures">
        {list.map((b) => {
          const name = say(TEXTURE_NAMES[b.asset]);
          return (
            <li key={b.asset}>
              <button type="button" disabled={readOnly} onClick={() => { placeTexture(actions, b, name, asFill); focusCanvas(); }}>
                <img src={assetUrl(b.asset)} alt="" loading="lazy" draggable={false} /><span>{name}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
