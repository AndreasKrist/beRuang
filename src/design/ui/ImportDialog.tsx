import { FileUp, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { worldBounds } from '../model/document';
import { unionRects } from '../model/geometry';
import type { DesignDocument, DesignImage, Point } from '../model/types';
import type { Editor } from '../editorStore';
import { FigmaError, figmaPages, importFigma, readFigmaLink, type FigmaPage } from '../figmaImport';
import { importHtml, MOST_HTML } from '../webImport';
import { useSay, type StringKey } from '../strings';
import { IconButton, moveInRow, SelectField } from './controls';
import { useModal } from './modal';

type Tab = 'html' | 'figma';
const WIDTHS = [['1440', 'importDesktop'], ['1024', 'importTablet'], ['390', 'importPhone']] as const;

/** Where something new has room: next to everything on the page, or in the middle of an empty one. */
function freeSpot(editor: Editor): Point {
  const { doc: { nodes }, pageId, camera, viewport } = editor.state;
  const all = unionRects(Object.values(nodes).filter((n) => n.parentId === pageId).map((n) => worldBounds(nodes, n.id)));
  return all ? { x: Math.round(all.x + all.width + 100), y: Math.round(all.y) } : { x: Math.round(camera.x + viewport.width / 2 / camera.zoom - 400), y: Math.round(camera.y + 80 / camera.zoom) };
}

/** Brings in a web page as HTML, or a file from Figma, and says at the end what could not come along. */
export default function ImportDialog({ editor, start = 'html', html: given = '', addImage, onClose }: { editor: Editor; start?: Tab; html?: string; addImage: (file: File) => Promise<DesignImage | null>; onClose: () => void }) {
  const say = useSay();
  const [tab, setTab] = useState<Tab>(start);
  const [html, setHtml] = useState(given);
  const [width, setWidth] = useState<'1440' | '1024' | '390'>('1440');
  const [link, setLink] = useState('');
  // Lives as long as this window. It is never saved, logged or sent anywhere but to Figma.
  const [token, setToken] = useState('');
  const [pages, setPages] = useState<{ name: string; pages: FigmaPage[] } | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ layers: number; skipped: [string, number][] } | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useModal(box, onClose);
  const figma = readFigmaLink(link);

  const finish = (result: { doc: DesignDocument; skipped: Partial<Record<string, number>>; layers: number }, ids: string[]) => {
    const first = result.doc.nodes[ids[0]];
    editor.adopt(result.doc, ids);
    if (first && result.doc.pages[first.parentId]) editor.openPage(first.parentId);
    editor.select(ids);
    editor.zoomToSelection();
    setDone({ layers: result.layers, skipped: Object.entries(result.skipped).filter((e): e is [string, number] => !!e[1]) });
  };
  const attempt = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setProblem(null);
    try { await work(); } catch (e) {
      const reason = e instanceof FigmaError ? e.problem : e instanceof Error && e.message === 'web-empty' ? 'webEmpty' : tab === 'html' ? 'webFailed' : 'figFailed';
      setProblem(say(reason as StringKey));
    } finally { setBusy(null); }
  };
  const runHtml = () => attempt(say('importReading'), async () => {
    if (html.length > MOST_HTML) { setProblem(say('webTooBig')); return; }
    const result = await importHtml(html, () => editor.state.doc, { width: Number(width), pageId: editor.state.pageId, at: freeSpot(editor), measure: editor.measure, addImage });
    finish(result, [result.id]);
  });
  const runFigma = (ids: string[]) => attempt(say('importReading'), async () => {
    const result = await importFigma(figma!, token.trim(), () => editor.state.doc, {
      ids, pageId: editor.state.pageId, at: freeSpot(editor), measure: editor.measure, addImage,
      onStep: (step, n, of) => setBusy(say(step === 'layers' ? 'importLayers' : 'importPictures', { n: Math.min(n + (step === 'layers' ? 1 : 0), of), of })),
    });
    finish(result, result.ids);
  });
  const lookUp = () => attempt(say('importReading'), async () => {
    const found = await figmaPages(figma!, token.trim());
    setPages(found);
    setPicked(found.pages.slice(0, 1).map((p) => p.id));
  });

  return createPortal(
    <dialog ref={box} className="new-design import-dialog" aria-labelledby="import-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="new-design__box">
        <header>
          <h2 id="import-title">{say('importTitle')}</h2>
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
        </header>
        {done ? (
          <div className="new-design__body">
            <p role="status"><strong>{say('importDone', { count: done.layers })}</strong></p>
            {done.skipped.length > 0 ? (
              <section aria-labelledby="import-skipped">
                <h3 id="import-skipped">{say('importSkipped')}</h3>
                <ul className="import-dialog__skipped">{done.skipped.map(([why, n]) => <li key={why}>{say(why as StringKey, { count: n })}</li>)}</ul>
              </section>
            ) : <p className="de-hint">{say('importAll')}</p>}
            <button type="button" className="btn btn--primary" autoFocus onClick={onClose}>{say('done')}</button>
          </div>
        ) : (
          <>
            <div className="de-tabs" role="tablist" aria-label={say('importTitle')} onKeyDown={(e) => moveInRow(e, true)}>
              {(['html', 'figma'] as const).map((t) => <button key={t} type="button" role="tab" id={`import-tab-${t}`} aria-controls="import-panel" aria-selected={tab === t} aria-pressed={undefined} tabIndex={tab === t ? 0 : -1} disabled={!!busy} onClick={() => { setTab(t); setProblem(null); }}>{t === 'html' ? 'HTML' : 'Figma'}</button>)}
            </div>
            <div id="import-panel" role="tabpanel" aria-labelledby={`import-tab-${tab}`} className="new-design__body import-dialog__form">
              {tab === 'html' ? (
                <>
                  <label className="import-dialog__field"><span>{say('importHtmlLabel')}</span>
                    <textarea className="de-hex" rows={10} spellCheck={false} value={html} placeholder="<section>…</section>" onChange={(e) => setHtml(e.target.value)} />
                  </label>
                  <p className="de-hint">{say('importHtmlHint')}</p>
                  <div className="import-dialog__row">
                    <SelectField label={say('importWidth')} value={width} options={WIDTHS.map(([value, key]) => ({ value, label: `${say(key)} (${value})` }))} onChange={setWidth} />
                    <button type="button" className="btn btn--secondary" disabled={!!busy} onClick={() => file.current?.click()}><FileUp size={15} /><span>{say('importFile')}</span></button>
                    <button type="button" className="btn btn--primary" disabled={!!busy || !html.trim()} onClick={() => void runHtml()}>{say('importRun')}</button>
                  </div>
                  <input ref={file} type="file" accept=".html,.htm,text/html" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setHtml); }} />
                </>
              ) : (
                <form className="import-dialog__form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (!figma || !token.trim()) return; void (figma.node ? runFigma([figma.node]) : pages ? runFigma(picked) : lookUp()); }}>
                  <label className="import-dialog__field"><span>{say('figLink')}</span>
                    <input className="de-hex" type="url" value={link} placeholder="https://www.figma.com/design/…" onChange={(e) => { setLink(e.target.value); setPages(null); }} />
                  </label>
                  {link.trim() !== '' && !figma && <p className="de-hint" role="alert">{say('figBadLink')}</p>}
                  <label className="import-dialog__field"><span>{say('figTokenLabel')}</span>
                    <input className="de-hex" type="password" autoComplete="off" data-1p-ignore data-lpignore="true" value={token} aria-describedby="import-token" onChange={(e) => setToken(e.target.value)} />
                  </label>
                  <p id="import-token" className="de-hint">{say('figTokenHint')} <a href="https://www.figma.com/developers/api#access-tokens" target="_blank" rel="noopener noreferrer">{say('figTokenHow')}</a></p>
                  {pages && (
                    <fieldset className="de-size-checks">
                      <legend>{say('figPages', { name: pages.name })}</legend>
                      {pages.pages.map((p) => (
                        <label key={p.id} className="de-check"><input type="checkbox" checked={picked.includes(p.id)} onChange={() => setPicked(picked.includes(p.id) ? picked.filter((k) => k !== p.id) : [...picked, p.id])} /><span>{p.name}</span></label>
                      ))}
                    </fieldset>
                  )}
                  <p className="de-hint">{say('figSvgHint')}</p>
                  <button type="submit" className="btn btn--primary" disabled={!!busy || !figma || !token.trim() || (!!pages && !picked.length)}>{say(figma?.node || pages ? 'importRun' : 'figShowPages')}</button>
                </form>
              )}
              {problem && <p role="alert" className="import-dialog__problem">{problem}</p>}
              <p role="status" className="de-hint">{busy}</p>
            </div>
          </>
        )}
      </div>
    </dialog>,
    document.body,
  );
}
