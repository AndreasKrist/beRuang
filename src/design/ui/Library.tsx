import { Minus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { useLanguage } from '../../i18n/translations';
import { layerName, type Actions } from '../actions';
import { ICON_SIZES } from '../model/iconLayer';
import { prefs, setPrefs, type Prefs } from '../prefs';
import { useKept } from './kept';
import { ColorRow } from './PaintEditor';
import { assetUrl } from '../builtins';
import { loadTemplate, type GalleryEntry } from '../gallery';
import { BUILTIN_IMAGES } from '../model/builtinImages';
import { ELEMENT_GROUPS, findElements, type ElementGroup, type ElementShape } from '../model/elements';
import { ICON_SETS, readIcons, searchIcons, type IconEntry, type IconSet } from '../model/icons';
import { FONT_PAIRS, type FontPair } from '../model/fontPairs';
import { mockupParts, MOCKUPS, type MockupFit, type MockupKind, type MockupView } from '../model/mockups';
import { gridCells, PHOTO_GRIDS, type PhotoGrid } from '../model/photoGrids';
import { brandColors, brandFonts, type Brand } from '../model/brand';
import { importPaletteColors } from '../model/styles';
import type { DesignStyles } from '../model/types';
import { placeElement, placeFontPair, placeFonts, placeLogo, placeIcon, placeMockup, placePhotoGrid, placeTexture } from '../libraryActions';
import { insertTemplate } from '../model/templates';
import type { DesignImage } from '../model/types';
import { useSay, type StringKey } from '../strings';
import { focusCanvas, NumberField, Section } from './controls';
import { EmojiLibrary } from './EmojiLibrary';
import { PeepsLibrary } from './PeepsLibrary';
import { StockPhotos, type PhotoSource } from './StockPhotos';
import { TemplateGallery } from './TemplateGallery';

export type LibraryPart = 'templates' | 'text' | 'elements' | 'icons' | 'textures' | 'mockups' | 'data' | 'emoji' | 'brand' | 'photos' | 'people';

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

export function Library({ part, query, onQuery, actions, brand, photos, onNotice, readOnly }: { photos?: PhotoSource; onQuery: (q: string) => void; brand?: BrandInUse; part: LibraryPart; query: string; actions: Actions; onNotice?: (text: string) => void; readOnly?: boolean }) {
  const say = useSay();
  const [lang] = useLanguage();
  if (part === 'elements') return <Elements query={query} readOnly={readOnly} onGrid={(g) => { placePhotoGrid(actions, g, say('photoGrid')); focusCanvas(); }} onPick={(e, name) => { placeElement(actions, e, name); focusCanvas(); }} />;
  if (part === 'icons') return <Icons actions={actions} query={query} readOnly={readOnly} onPick={(icon, set) => { placeIcon(actions, icon, set); focusCanvas(); }} />;
  if (part === 'textures') return <Textures query={query} actions={actions} readOnly={readOnly} />;
  if (part === 'text') return <Pairs query={query} readOnly={readOnly} onPick={(pair) => { placeFontPair(actions, pair, say('pairHeading'), say('pairBody')); focusCanvas(); }} />;
  if (part === 'brand') return <BrandLibrary actions={actions} brand={brand} readOnly={readOnly} onNotice={onNotice} />;
  if (part === 'photos') return <StockPhotos actions={actions} source={photos} query={query} onQuery={onQuery} onNotice={onNotice} readOnly={readOnly} />;
  if (part === 'people') return <PeepsLibrary actions={actions} readOnly={readOnly} />;
  if (part === 'emoji') return <EmojiLibrary actions={actions} query={query} readOnly={readOnly} />;
  if (part === 'data') return <DataLibrary actions={actions} query={query} readOnly={readOnly} />;
  if (part === 'mockups') return <Mockups actions={actions} query={query} readOnly={readOnly} onNotice={onNotice} />;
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

function Elements({ query, readOnly, onGrid, onPick }: { query: string; readOnly?: boolean; onGrid: (g: PhotoGrid) => void; onPick: (e: ElementShape, name: string) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const found = useMemo(() => findElements(query), [query]);
  const words = query.toLowerCase().trim();
  const grids = PHOTO_GRIDS.filter((g) => !words || `${say('photoGrids')} photo grid collage kolase foto ${g.count}`.toLowerCase().includes(words));
  return (
    <div className="de-library">
      {grids.length > 0 && (
        <Section title={say('photoGrids')}>
          <ul className="de-tiles">
            {grids.map((g) => (
              <li key={g.id}><button type="button" disabled={readOnly} title={`${say('photoGrid')} (${g.count})`} aria-label={say('insertTemplate', { name: `${say('photoGrid')} ${g.id}` })} onClick={() => onGrid(g)}>
                <svg viewBox="0 0 100 100" aria-hidden="true">{gridCells(g).map((c, i) => { const [w, h] = [Math.min(100, 100 * g.ratio), Math.min(100, 100 / g.ratio)]; return <rect key={i} x={(100 - w) / 2 + c.x * w + 2} y={(100 - h) / 2 + c.y * h + 2} width={c.width * w - 4} height={c.height * h - 4} rx={3} fill="currentColor" opacity={0.3 + (i % 3) * 0.15} />; })}</svg>
              </button></li>
            ))}
          </ul>
          <p className="de-hint">{say('photoGridHint')}</p>
        </Section>
      )}
      {!found.length && !grids.length && <p className="de-hint">{say('nothingFound')}</p>}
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

/** Says that the next pick goes into what is selected, and lets people out of that. */
export function Replacing({ actions }: { actions: Actions }) {
  const say = useSay();
  const replacing = useStore(actions.editor.store, (s) => s.replacing);
  const nodes = useStore(actions.editor.store, (s) => s.doc.nodes);
  if (!replacing) return null;
  const [first] = replacing.ids;
  return <p className="de-warn" role="status">{say(replacing.kind === 'icon' ? 'replacingIcon' : 'replacingPhoto', { name: replacing.ids.length > 1 ? say('selected', { count: replacing.ids.length }) : nodes[first] ? layerName(nodes[first]) : '' })} <button type="button" className="de-link" onClick={() => actions.editor.set({ replacing: null })}>{say('cancel')}</button></p>;
}

const PAGE = 180;
function Icons({ actions, query, readOnly, onPick }: { actions: Actions; query: string; readOnly?: boolean; onPick: (icon: IconEntry, set: IconSet) => void }) {
  const say = useSay();
  const [set, setSet] = useKept<IconSet>(actions, 'icon-set', 'lucide');
  const [look, setLook] = useState(prefs());
  const change = (to: Partial<Prefs>) => { setPrefs(to); setLook(prefs()); };
  const replacing = useStore(actions.editor.store, (s) => s.replacing?.kind === 'icon');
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
      {replacing ? <Replacing actions={actions} /> : (
        <div className="de-icon-look" role="group" aria-label={say('iconLook')}>
          <div className="de-pills" role="group" aria-label={say('size')}>
            {ICON_SIZES.map((s) => <button key={s} type="button" aria-pressed={look.iconSize === s} onClick={() => change({ iconSize: s })}>{s}</button>)}
          </div>
          <label className="de-check"><input type="checkbox" checked={!look.iconColor} onChange={(e) => change({ iconColor: e.target.checked ? '' : '#16161A' })} />{say('iconAutoColor')}</label>
          {look.iconColor && <ColorRow editor={actions.editor} label={say('color')} color={look.iconColor} onChange={(iconColor) => change({ iconColor })} />}
          {line && <NumberField label={say('strokeWidth')} icon={<Minus size={13} />} min={0.5} max={6} step={0.25} value={look.iconStroke} mixedLabel="" onChange={(iconStroke) => change({ iconStroke })} />}
        </div>
      )}
      {failed && <p className="de-hint" role="alert">{say('libraryLoadFailed')} <button type="button" className="de-link" onClick={() => setAttempt((n) => n + 1)}>{say('tryAgain')}</button></p>}
      {!icons && !failed && <p className="de-hint" role="status">{say('waitIcons')}</p>}
      {icons && !found.length && <p className="de-hint">{say('nothingFound')}</p>}
      <ul className="de-tiles de-tiles--icons">
        {found.slice(0, most).map((icon) => (
          <li key={icon.name}>
            <button type="button" disabled={readOnly} title={icon.name} aria-label={say('insertTemplate', { name: icon.name })} onClick={() => onPick(icon, set)}>
              <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true"><path d={icon.d} {...(line ? { fill: 'none', stroke: 'currentColor', strokeWidth: look.iconStroke, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const } : { fill: 'currentColor' })} /></svg>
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
  const [asFill, setAsFill] = useKept(actions, 'texture-fill', false);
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

const VIEWS: [MockupView, StringKey][] = [['front', 'viewFront'], ['left', 'viewLeft'], ['right', 'viewRight'], ['above', 'viewAbove']];
/** The shapes the little pictures are drawn around. */
const SAMPLE: Record<MockupKind, [number, number]> = { phone: [390, 844], tablet: [834, 1112], laptop: [1440, 900], monitor: [1600, 900], browser: [1440, 860], poster: [700, 990], card: [900, 550] };

function MockupPicture({ kind }: { kind: MockupKind }) {
  const [w, h] = SAMPLE[kind];
  const room = Math.min(w, h) * 0.28;
  return (
    <svg viewBox={`${-room} ${-room} ${w + room * 2} ${h + room * 2}`} aria-hidden="true">
      {mockupParts(kind, w, h).map((p, i) => (p.screen
        ? <rect key={i} width={w} height={h} rx={p.radius} fill="var(--color-accent-soft)" stroke="var(--color-accent)" strokeWidth={Math.min(w, h) * 0.008} />
        : <path key={i} d={p.d} fill={p.fill ?? 'none'} stroke={p.stroke} strokeWidth={p.strokeWidth} />))}
    </svg>
  );
}

function Mockups({ actions, query, readOnly, onNotice }: { actions: Actions; query: string; readOnly?: boolean; onNotice?: (text: string) => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [view, setView] = useState<MockupView>('front');
  const [fit, setFit] = useState<MockupFit>('fit');
  const words = query.toLowerCase().trim();
  return (
    <div className="de-library">
      <p className="de-hint">{say('mockupHint')}</p>
      <div className="de-pills" role="group" aria-label={say('mockupView')}>
        {VIEWS.map(([id, key]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{say(key)}</button>)}
      </div>
      <div className="de-pills" role="group" aria-label={say('mockupFit')}>
        {([['fit', 'mockupWhole'], ['fill', 'mockupFill']] as const).map(([id, key]) => <button key={id} type="button" aria-pressed={fit === id} onClick={() => setFit(id)}>{say(key)}</button>)}
      </div>
      <ul className="de-tiles de-tiles--pictures">
        {MOCKUPS.filter((m) => !words || `${m.en} ${m.idn}`.toLowerCase().includes(words)).map((m) => {
          const name = lang === 'id' ? m.idn : m.en;
          return <li key={m.id}><button type="button" disabled={readOnly} onClick={() => { if (placeMockup(actions, m.id, view, name, fit)) focusCanvas(); else onNotice?.(say('mockupNeedsFrame')); }}><span className="de-mockup"><MockupPicture kind={m.id} /></span><span>{name}</span></button></li>;
        })}
      </ul>
    </div>
  );
}

/** Small pictures of what each kind looks like. */
const DATA_ART = {
  table: 'M8 14h84v72H8ZM8 32h84M8 50h84M8 68h84M36 14v72M64 14v72', bar: 'M12 88V56h16v32ZM38 88V30h16v58ZM64 88V44h16v44ZM6 90h88', line: 'M8 74l24-26 22 12 36-42M6 90h88', area: 'M8 88V66l24-20 22 12 36-34v64Z',
  pie: 'M50 10a40 40 0 1 1-38 52l38-12ZM44 6v40L8 58A38 38 0 0 1 44 6Z', donut: 'M50 8a42 42 0 1 1 0 84a42 42 0 0 1 0-84ZM50 30a20 20 0 1 0 0 40a20 20 0 0 0 0-40Z', qr: 'M10 10h26v26H10ZM18 18h10v10H18ZM64 10h26v26H64ZM72 18h10v10H72ZM10 64h26v26H10ZM18 72h10v10H18ZM46 10h8v20h-8ZM46 46h20v8H46ZM64 64h10v10H64ZM80 80h10v10H80ZM80 56h10v10H80ZM46 66h8v24h-8Z',
} as const;
const DATA_KINDS = [['table', 'table'], ['bar', 'chartBar'], ['line', 'chartLine'], ['area', 'chartArea'], ['pie', 'chartPie'], ['donut', 'chartDonut'], ['qr', 'qr']] as const;

function DataLibrary({ actions, query, readOnly }: { actions: Actions; query: string; readOnly?: boolean }) {
  const say = useSay();
  const words = query.toLowerCase().trim();
  return (
    <div className="de-library">
      <ul className="de-tiles de-tiles--pictures">
        {DATA_KINDS.filter(([, key]) => !words || `${say(key)} ${say('chart')}`.toLowerCase().includes(words)).map(([id, key]) => (
          <li key={id}><button type="button" disabled={readOnly} onClick={() => { void import('../dataLibrary').then((m) => { m.placeData(actions, id, say); focusCanvas(); }); }}>
            <span className="de-mockup"><svg viewBox="0 0 100 100" aria-hidden="true"><path d={DATA_ART[id]} fill={id === 'table' || id === 'line' ? 'none' : 'var(--color-accent)'} fillRule="evenodd" stroke="var(--color-accent)" strokeWidth={id === 'qr' || id === 'donut' ? 0 : 3} strokeLinejoin="round" /></svg></span>
            <span>{say(key)}</span>
          </button></li>
        ))}
      </ul>
      <p className="de-hint">{say('dataHint')}</p>
    </div>
  );
}

export interface BrandInUse { kit: Brand; styles: DesignStyles | null; addImage: (file: File) => Promise<DesignImage | null> }
/** Logos, colors, fonts and templates of the space, ready to use. */
function BrandLibrary({ actions, brand, readOnly, onNotice }: { actions: Actions; brand?: BrandInUse; readOnly?: boolean; onNotice?: (text: string) => void }) {
  const say = useSay();
  const colors = brandColors(brand?.styles);
  const fonts = brandFonts(brand?.styles);
  const kit = brand?.kit ?? { logos: [], templates: [] };
  if (!colors.length && !fonts.heading && !kit.logos.length && !kit.templates.length) return <div className="de-library"><p className="de-hint">{say('brandEmpty')}</p></div>;
  return (
    <div className="de-library">
      {kit.logos.length > 0 && (
        <Section title={say('brandLogos')}>
          <ul className="de-tiles de-tiles--pictures">
            {kit.logos.map((l) => <li key={l.id}><button type="button" disabled={readOnly} onClick={() => { void placeLogo(actions, l, brand!.addImage).then((ok) => { if (ok) focusCanvas(); else onNotice?.(say('imageFailed', { name: l.name })); }); }}><span className="de-mockup"><img src={l.kind === 'svg' ? `data:image/svg+xml,${encodeURIComponent(l.data)}` : l.data} alt="" /></span><span>{l.name}</span></button></li>)}
          </ul>
        </Section>
      )}
      {colors.length > 0 && (
        <Section title={say('brandColors')}>
          <span className="de-strip" aria-hidden="true">{colors.map((c) => <i key={c.id} style={{ background: c.hex }} title={c.name} />)}</span>
          <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={readOnly} onClick={() => { let count = 0; actions.editor.edit((e) => { count = importPaletteColors(e, colors.map((c) => c.hex), say('color')).length; }); onNotice?.(count ? say('paletteImported', { count }) : say('paletteNoNew')); }}>{say('brandInsertColors')}</button>
        </Section>
      )}
      {fonts.heading && (
        <Section title={say('brandFonts')}>
          <p className="de-hint">{say('brandFontsNow', { heading: fonts.heading.fontFamily, body: fonts.body?.fontFamily ?? fonts.heading.fontFamily })}</p>
          <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={readOnly} onClick={() => { placeFonts(actions, fonts.heading!, fonts.body ?? fonts.heading!, say('pairHeading'), say('pairBody')); focusCanvas(); }}>{say('brandApplyFonts')}</button>
          <p className="de-hint">{say('pairsHint')}</p>
        </Section>
      )}
      {kit.templates.length > 0 && (
        <Section title={say('brandTemplates')}>
          <ul className="de-pairs">
            {kit.templates.map((t) => <li key={t.id}><button type="button" disabled={readOnly} onClick={() => { actions.placeFrame(t.width, t.height, (e, parentId, x, y) => insertTemplate(e, t, parentId, x, y)); focusCanvas(); }}>{t.preview && <img src={t.preview} alt="" />}<strong>{t.name}</strong><small>{t.width} × {t.height}</small></button></li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}
