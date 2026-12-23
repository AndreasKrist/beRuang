import { Plus, Star, Trash2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/translations';
import { friendlyError } from '../../utils/friendlyError';
import type { DesignFiles } from '../files';
import { brandColors, brandFits, brandFonts, brandOf, brandTemplate, isBrandText, MOST_LOGO, withBrand, type Brand, type BrandLogo } from '../model/brand';
import type { CustomFontRecord } from '../model/customFonts';
import { createDocument, Edit, newId } from '../model/document';
import { FONT_PAIRS } from '../model/fontPairs';
import type { SpaceComponentLibrary } from '../model/library';
import { PALETTE_KINDS, paletteFrom } from '../model/palette';
import { addColor, addTextStyle, emptyStyles, importPaletteColors, patchColor, patchTextStyle, removeColor, sorted } from '../model/styles';
import type { DesignTemplate } from '../model/templates';
import type { DesignStyles } from '../model/types';
import { useSay } from '../strings';
import { Strip } from './ColorIdeas';
import { EditableName, IconButton } from './controls';
import { useModal } from './modal';

const pairPictures = import.meta.glob<string>('../assets/pairs/*.webp', { query: '?url', import: 'default', eager: true });

/** A picture small enough to be kept with the space. */
async function shrink(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  for (const most of [512, 360, 256, 160]) {
    const scale = Math.min(1, most / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/webp', 0.9);
    if (data.length <= MOST_LOGO) return data;
  }
  return null;
}
export const logoSrc = (l: BrandLogo): string => (l.kind === 'svg' ? `data:image/svg+xml,${encodeURIComponent(l.data)}` : l.data);

/** Logos, colors, fonts and templates of a space, in one place. Everything is saved right away. */
export default function BrandKit({ files, spaceId, spaceName, templates, onUse, onNotice, onClose }: {
  files: DesignFiles; spaceId: string; spaceName?: string; templates: DesignTemplate[]; onUse: (t: DesignTemplate) => void; onNotice: (text: string) => void; onClose: () => void;
}) {
  const say = useSay();
  const [lang] = useLanguage();
  const box = useRef<HTMLDialogElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const pickFont = useRef<HTMLInputElement>(null);
  const [styles, setStyles] = useState<DesignStyles | null>(null);
  const [library, setLibrary] = useState<SpaceComponentLibrary | null>(null);
  const [fonts, setFonts] = useState<CustomFontRecord[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [seed, setSeed] = useState('#2653F5');
  useModal(box, onClose);
  useEffect(() => {
    let live = true;
    void Promise.all([files.loadSpaceTokens(spaceId), files.loadSpaceLibrary(spaceId), files.listSpaceFonts(spaceId)]).catch(() => [null, null, []] as const).then(([t, l, f]) => {
      if (!live) return;
      setStyles(t?.styles ?? null); setLibrary(l); setFonts([...f]); setReady(true);
    });
    return () => { live = false; };
  }, [files, spaceId]);

  const work = useCallback(async (run: () => Promise<void>) => {
    setBusy(true);
    try { await run(); } catch (e) { onNotice(friendlyError(e, say('brandFailed'))); } finally { setBusy(false); }
  }, [onNotice, say]);
  /** The same commands as in the editor, on nothing but the styles. */
  const change = (make: (e: Edit) => void) => work(async () => {
    const edit = new Edit({ ...createDocument('brand'), styles: styles && Object.keys(styles.modes).length ? styles : emptyStyles() });
    make(edit);
    const next = edit.finish().styles;
    setStyles(next);
    setStyles((await files.saveSpaceTokens(spaceId, next)).styles);
  });
  const saveBrand = (brand: Brand) => work(async () => {
    if (!brandFits(brand)) { onNotice(say('brandFull')); return; }
    // Somebody may have published components since this was opened.
    const now = await files.loadSpaceLibrary(spaceId);
    setLibrary(await files.saveSpaceLibrary(spaceId, withBrand(now, brand)));
  });
  const addLogo = (file: File) => work(async () => {
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Logo';
    const svg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
    const data = svg ? await file.text() : await shrink(file).catch(() => null);
    if (!data || data.length > MOST_LOGO || (svg && !/<svg[\s>]/i.test(data))) { onNotice(say(data && data.length > MOST_LOGO ? 'brandLogoBig' : 'brandLogoBad')); return; }
    await saveBrand({ ...brand, logos: [...brand.logos, { id: newId(), name, kind: svg ? 'svg' : 'image', data }] });
  });

  const brand = brandOf(library);
  const colors = brandColors(styles);
  const look = brandFonts(styles);
  const pair = FONT_PAIRS.find((p) => p.heading.family === look.heading?.fontFamily && p.body.family === look.body?.fontFamily);
  const setPair = (id: string) => {
    const p = FONT_PAIRS.find((k) => k.id === id)!;
    void change((e) => {
      for (const [which, name, font, size] of [['heading', say('pairNameHeading'), p.heading, 40], ['body', say('pairNameBody'), p.body, 16]] as const) {
        const next = { fontFamily: font.family, fontWeight: font.weight, fontSize: size, lineHeight: which === 'heading' ? 1.1 : 1.5, letterSpacing: 0, italic: 'italic' in font && !!font.italic };
        const old = sorted(e.styles.texts).find((t) => isBrandText(t.name, which));
        if (old) patchTextStyle(e, old.id, { look: { ...old.look, ...next, fontSize: old.look.fontSize, lineHeight: old.look.lineHeight } }); else addTextStyle(e, name, next);
      }
    });
  };
  const starred = new Set(brand.templates.map((t) => t.id));
  return createPortal(
    <dialog ref={box} className="new-design brand-kit" aria-labelledby="brand-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="new-design__box">
        <header>
          <h2 id="brand-title">{spaceName ? say('brandOf', { name: spaceName }) : say('brandKit')}</h2>
          {busy && <span className="de-hint" role="status">{say('saving')}</span>}
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
        </header>
        <div className="new-design__body" aria-busy={!ready}>
          {!ready ? <p className="de-hint">{say('waitBrand')}</p> : (
            <>
              <section>
                <div className="brand-kit__head"><h3>{say('brandLogos')}</h3><button type="button" className="btn btn--secondary btn--sm" disabled={busy || brand.logos.length >= 8} onClick={() => pick.current?.click()}><Upload size={14} /><span>{say('brandAddLogo')}</span></button></div>
                <input ref={pick} type="file" hidden accept="image/svg+xml,image/png,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void addLogo(f); }} />
                {!brand.logos.length && <p className="de-hint">{say('brandNoLogos')}</p>}
                <ul className="brand-kit__logos">
                  {brand.logos.map((l) => (
                    <li key={l.id}>
                      <span><img src={logoSrc(l)} alt="" /></span>
                      <EditableName value={l.name} label={say('rename')} editing={renaming === l.id} onEditing={(on) => setRenaming(on ? l.id : null)} onSave={(name) => void saveBrand({ ...brand, logos: brand.logos.map((k) => (k.id === l.id ? { ...k, name } : k)) })} />
                      <IconButton label={say('brandRemove', { name: l.name })} onClick={() => void saveBrand({ ...brand, logos: brand.logos.filter((k) => k.id !== l.id) })}><Trash2 size={13} /></IconButton>
                    </li>
                  ))}
                </ul>
              </section>
              <section>
                <div className="brand-kit__head"><h3>{say('brandColors')}</h3><button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void change((e) => { addColor(e, `${say('color')} ${colors.length + 1}`, '#2653F5'); })}><Plus size={14} /><span>{say('addColorStyle')}</span></button></div>
                <ul className="brand-kit__colors">
                  {colors.map((c) => (
                    <li key={c.id}>
                      <ColorInput value={c.hex} label={c.name} onChange={(hex) => void change((e) => patchColor(e, c.id, { value: hex }))} />
                      <EditableName value={c.name} label={say('rename')} editing={renaming === c.id} onEditing={(on) => setRenaming(on ? c.id : null)} onSave={(name) => void change((e) => patchColor(e, c.id, { name }))} />
                      <small>{c.hex}</small>
                      <IconButton label={say('brandRemove', { name: c.name })} onClick={() => void change((e) => removeColor(e, c.id))}><Trash2 size={13} /></IconButton>
                    </li>
                  ))}
                </ul>
                <div className="brand-kit__seed">
                  <ColorInput value={seed} label={say('palPick')} onChange={setSeed} />
                  <span className="de-hint">{say('palFromOne')}</span>
                  {PALETTE_KINDS.map((k) => { const list = paletteFrom(seed, k); return <button key={k} type="button" disabled={busy} aria-label={say(({ shades: 'palShades', brand: 'palBrand', near: 'palNear', opposite: 'palOpposite', three: 'palThree' } as const)[k])} onClick={() => void change((e) => { importPaletteColors(e, list, say('color')); })}><Strip colors={list} /></button>; })}
                </div>
              </section>
              <section>
                <div className="brand-kit__head"><h3>{say('brandFonts')}</h3><button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => pickFont.current?.click()}><Upload size={14} /><span>{say('brandAddFont')}</span></button></div>
                <input ref={pickFont} type="file" hidden accept=".woff2,.ttf,.otf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void work(async () => { await files.uploadSpaceFont(spaceId, f); setFonts(await files.listSpaceFonts(spaceId)); }); }} />
                {fonts.length > 0 && <ul className="brand-kit__fonts">{fonts.map((f) => <li key={f.id}><span>{f.family}</span><IconButton label={say('brandRemove', { name: f.family })} onClick={() => void work(async () => { await files.deleteSpaceFont(spaceId, f.id); setFonts(await files.listSpaceFonts(spaceId)); })}><Trash2 size={13} /></IconButton></li>)}</ul>}
                <p className="de-hint">{look.heading ? say('brandFontsNow', { heading: look.heading.fontFamily, body: look.body?.fontFamily ?? look.heading.fontFamily }) : say('brandFontsHint')}</p>
                <ul className="brand-kit__pairs">
                  {FONT_PAIRS.map((p) => <li key={p.id}><button type="button" disabled={busy} aria-pressed={pair?.id === p.id} onClick={() => setPair(p.id)}><img src={pairPictures[`../assets/pairs/${p.id}.webp`]} alt="" loading="lazy" /><span>{lang === 'id' ? p.idn : p.en}</span></button></li>)}
                </ul>
              </section>
              <section>
                <div className="brand-kit__head"><h3>{say('brandTemplates')}</h3></div>
                <p className="de-hint">{say(templates.length || brand.templates.length ? 'brandTemplatesHint' : 'brandNoTemplates')}</p>
                <ul className="brand-kit__templates">
                  {[...brand.templates, ...templates.filter((t) => !starred.has(t.id))].map((t) => (
                    <li key={t.id}>
                      <IconButton label={say(starred.has(t.id) ? 'brandUnstar' : 'brandStar', { name: t.name })} on={starred.has(t.id)} onClick={() => void saveBrand({ ...brand, templates: starred.has(t.id) ? brand.templates.filter((k) => k.id !== t.id) : [...brand.templates, brandTemplate(t)] })}><Star size={14} fill={starred.has(t.id) ? 'currentColor' : 'none'} /></IconButton>
                      <span>{t.name} <small>{t.width} × {t.height}</small></span>
                      <button type="button" className="de-link" onClick={() => onUse(t)}>{say('brandUse')}</button>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

/** The system's own picker, saved once it is closed instead of at every move. */
function ColorInput({ value, label, onChange }: { value: string; label: string; onChange: (hex: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  const save = useRef(onChange);
  save.current = onChange;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    const done = () => { if (el && el.value.toUpperCase() !== value.toUpperCase()) save.current(el.value.toUpperCase()); };
    // React's onChange fires while dragging; the real event only at the end.
    el?.addEventListener('change', done);
    return () => el?.removeEventListener('change', done);
  }, [value]);
  return <input ref={input} type="color" className="brand-kit__color" aria-label={label} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} onChange={() => {}} />;
}
