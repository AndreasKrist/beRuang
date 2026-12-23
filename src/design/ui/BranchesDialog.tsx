import { ArrowLeft, ArrowRight, GitBranch, GitMerge, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/translations';
import { friendlyError } from '../../utils/friendlyError';
import { layerName } from '../actions';
import type { Editor } from '../editorStore';
import { Engine } from '../engine/engine';
import type { BranchesApi, BranchList } from '../files';
import { worldMatrix } from '../model/document';
import { transformRect } from '../model/geometry';
import { compareDocs, itemKey, mergeDocs, scenesOf, sceneOf, type MergeItem, type Side } from '../model/merge';
import type { DesignDocument, DesignImage } from '../model/types';
import { shownName, useSay, type Say, type StringKey } from '../strings';
import { EditableName, IconButton } from './controls';
import { useModal } from './modal';

interface Three { id: string; name: string; base: DesignDocument; main: DesignDocument; branch: DesignDocument; mergedAt: number | null }

const MARKS = { added: '+', removed: '−', changed: '≠' } as const;
const KINDS: Record<MergeItem['kind'], StringKey> = { added: 'branchAdded', removed: 'branchRemoved', changed: 'branchChanged' };
const GROUPS: Record<string, StringKey> = { pages: 'page', 'styles.colors': 'color', 'styles.texts': 'text', 'styles.modes': 'branchMode', 'styles.numbers': 'branchToken', 'styles.shadows': 'branchToken', 'styles.booleans': 'branchToken' };

/** What something is called, from whichever version still has it. */
function nameOf(i: MergeItem, docs: DesignDocument[], say: Say): string {
  for (const d of docs) {
    if (i.group === 'nodes') { const n = d.nodes[i.id]; if (n) return layerName(n); continue; }
    const table = (i.group === 'pages' ? d.pages : (d.styles as unknown as Record<string, Record<string, { name?: string }>>)[i.group.slice(7)]) as Record<string, { name?: string }> | undefined;
    const name = table?.[i.id]?.name;
    if (name) return `${say(GROUPS[i.group] ?? 'branchToken')}: ${shownName(name)}`;
  }
  return i.id;
}

/**
 * Branches of the open design: make one, open one, see what it changed next to the design, and merge it. The pictures
 * are drawn by an engine of their own, because the two versions can have different images.
 */
export default function BranchesDialog({ editor, api, loadImage, onNotice, onClose }: { editor: Editor; api: BranchesApi; loadImage: (image: DesignImage) => Promise<Blob | null>; onNotice: (text: string) => void; onClose: () => void }) {
  const say = useSay();
  const [lang] = useLanguage();
  const [list, setList] = useState<BranchList | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [three, setThree] = useState<Three | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  useModal(box, onClose);
  const load = () => api.list().then(setList, (e) => setProblem(friendlyError(e, say('branchFailed'))));
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The button that was pressed went with the view it was in: the title of the new one is where you are.
  const title = useRef<HTMLHeadingElement>(null);
  const comparing = !!three;
  useEffect(() => { if (document.activeElement === document.body || document.activeElement === box.current) title.current?.focus(); }, [comparing]);

  // Whatever was deleted took the focus with it: on to the branch that is in its place now, or the last one, or the title.
  const items = useRef<HTMLUListElement>(null);
  const gone = useRef<number | null>(null);
  useEffect(() => {
    if (busy || gone.current === null) return;
    const rows = [...(items.current?.querySelectorAll('li') ?? [])].slice(1);
    const row = rows[Math.min(gone.current, rows.length - 1)];
    gone.current = null;
    if (document.activeElement !== document.body && document.activeElement !== box.current) return;
    (row?.querySelector<HTMLElement>('button:not(:disabled)') ?? title.current)?.focus();
  }, [busy, list]);

  const attempt = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    setProblem(null);
    try { await work(); } catch (e) { setProblem(friendlyError(e, say('branchFailed'))); } finally { setBusy(null); }
  };
  /** All three versions, as new as they get. The one that is open here comes from the editor. */
  const read = async (id: string, label: string): Promise<Three> => {
    const from = await api.base(id);
    if (!from) throw new Error('That branch is gone.');
    const get = async (which: string) => (which === api.openId ? editor.state.doc : await api.load(which));
    const [main, branch] = await Promise.all([get(from.mainId), get(id)]);
    if (!main || !branch) throw new Error('That branch is gone.');
    return { id, name: label, base: from.doc, main, branch, mergedAt: from.mergedAt };
  };
  const compare = (id: string, label: string) => attempt(say('branchReading'), async () => setThree(await read(id, label)));
  const when = (t: number) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t);
  const here = list?.branches.find((b) => b.id === api.openId);

  return createPortal(
    <dialog ref={box} className={`new-design branches${three ? ' branches--wide' : ''}`} aria-labelledby="branches-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="new-design__box">
        <header>
          {three && <IconButton label={say('back')} onClick={() => { setThree(null); void load(); }}><ArrowLeft size={18} /></IconButton>}
          <h2 id="branches-title" ref={title} tabIndex={-1}>{three ? say('branchCompareTitle', { name: three.name }) : say('branches')}</h2>
          <IconButton label={say('close')} onClick={onClose}><X size={18} /></IconButton>
        </header>
        {problem && <p role="alert" className="import-dialog__problem">{problem}</p>}
        <p role="status" className="sr-only">{busy ?? ''}</p>
        {three ? (
          <Compare
            three={three} busy={!!busy} loadImage={loadImage}
            onMerge={(picks) => attempt(say('branchMerging'), async () => {
              // Somebody may have gone on working while the choices were being made.
              const now = await read(three.id, three.name);
              if (now.mergedAt) { setThree(now); return; }
              if (compareDocs(now.base, now.main, now.branch).conflicts.some((c) => !picks[itemKey(c)])) { setThree(now); setProblem(say('branchMoved')); return; }
              const make = (main: DesignDocument) => mergeDocs(now.base, main, now.branch, picks, editor.measure);
              if (api.openId === three.id) await api.write(now.main.id, make); else {
                // Undoing the merge makes the branch one that isn't merged again, one after the other in the order it happened.
                let last = Promise.resolve();
                let at: number | null = null;
                const { id } = three;
                const note = (there: boolean) => { last = last.catch(() => {}).then(async () => { if (there) at = await api.merged(id); else if (at !== null) { await api.unmerged(id, at); at = null; } }); return last; };
                editor.adopt(make(editor.state.doc), [], (there) => { note(there).catch((e) => { if (!there) onNotice(friendlyError(e, say('branchFailed'))); }); });
                await note(true);
              }
              if (api.openId === three.id) await api.merged(three.id);
              onNotice(say('branchMerged', { name: three.name }));
              onClose();
              if (api.openId === three.id) api.open(now.main.id);
            })}
          />
        ) : (
          <div className="new-design__body">
            <p className="de-hint">{say('branchHint')}</p>
            {!list && !problem && <p className="de-hint" role="status">{say('branchReading')}</p>}
            {list && (
              <ul className="branches__list" ref={items}>
                <li aria-current={!here || undefined}>
                  <div><strong>{list.main.name}</strong><small>{say('branchMain')} · {when(list.main.updatedAt)}</small></div>
                  {here ? <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} onClick={() => api.open(list.main.id)}>{say('branchOpen')}</button> : <span className="branches__here">{say('branchHere')}</span>}
                </li>
                {list.branches.map((b, i) => (
                  <li key={b.id} aria-current={b.id === api.openId || undefined}>
                    <GitBranch size={15} aria-hidden="true" />
                    <div>
                      <strong><EditableName value={b.name} label={say('rename')} editing={renaming === b.id} onEditing={(on) => setRenaming(on ? b.id : null)} onSave={(next) => void attempt(say('saving'), async () => { await api.rename(b.id, next); await load(); })} /></strong>
                      <small>{b.mergedAt ? say('branchMergedAt', { when: when(b.mergedAt) }) : `${b.by} · ${when(b.updatedAt)}`}</small>
                    </div>
                    {b.id === api.openId ? <span className="branches__here">{say('branchHere')}</span> : <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} onClick={() => api.open(b.id)}>{say('branchOpen')}</button>}
                    {!b.mergedAt && <button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} onClick={() => void compare(b.id, b.name)}><GitMerge size={13} /><span>{say('branchCompare')}</span></button>}
                    {api.remove && b.id !== api.openId && (deleting === b.id
                      ? <button type="button" className="btn btn--danger btn--sm" autoFocus onBlur={() => setDeleting(null)} disabled={!!busy} onClick={() => void attempt(say('saving'), async () => { gone.current = i; setDeleting(null); await api.remove!(b.id); await load(); })}>{say('branchDeleteSure')}</button>
                      : <IconButton label={say('branchDelete', { name: b.name })} disabled={!!busy} onClick={() => setDeleting(b.id)}><Trash2 size={14} /></IconButton>)}
                  </li>
                ))}
              </ul>
            )}
            {list && !here && (
              <form className="import-dialog__row" onSubmit={(e) => { e.preventDefault(); void attempt(say('branchMaking'), async () => { const id = await api.create(name.trim() || say('branchName', { n: list.branches.length + 1 }), editor.state.doc); onClose(); api.open(id); }); }}>
                <input className="de-hex" type="text" maxLength={80} aria-label={say('branchNew')} placeholder={say('branchName', { n: list.branches.length + 1 })} value={name} onChange={(e) => setName(e.target.value)} />
                <button type="submit" className="btn btn--primary" disabled={!!busy}><Plus size={15} /><span>{say('branchNew')}</span></button>
              </form>
            )}
          </div>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

function Compare({ three, busy, loadImage, onMerge }: { three: Three; busy: boolean; loadImage: (image: DesignImage) => Promise<Blob | null>; onMerge: (picks: Record<string, Side>) => void }) {
  const say = useSay();
  const { base, main, branch } = three;
  const comparison = useMemo(() => compareDocs(base, main, branch), [base, main, branch]);
  const scenes = useMemo(() => scenesOf(comparison, base, main, branch), [comparison, base, main, branch]);
  const [picks, setPicks] = useState<Record<string, Side>>({});
  const [chosen, setChosen] = useState<string | null>(null);
  const scene = scenes.find((s) => s.items.some((i) => i.id === chosen)) ?? scenes[0];
  const docs = [branch, main, base];
  const open = comparison.conflicts.filter((c) => !picks[itemKey(c)]).length;
  const plain = comparison.items.filter((i) => !i.conflict);
  const engine = useEngine(main, branch, loadImage);
  const pick = (i: MergeItem, side: Side) => { setPicks((p) => ({ ...p, [itemKey(i)]: side })); setChosen(i.id); };
  if (three.mergedAt || (!comparison.items.length && !comparison.conflicts.length)) return <div className="new-design__body"><p className="de-hint">{say(three.mergedAt ? 'branchWasMerged' : 'branchSame')}</p></div>;
  return (
    <>
      <div className="branches__compare">
        <div className="branches__changes">
          {comparison.conflicts.length > 0 && (
            <section aria-labelledby="branch-conflicts">
              <h3 id="branch-conflicts">{say('branchConflicts', { count: comparison.conflicts.length })}</h3>
              <p className="de-hint">{say('branchConflictHint')}</p>
              <div className="branches__all">
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => setPicks(Object.fromEntries(comparison.conflicts.map((c) => [itemKey(c), 'main'])))}>{say('branchAllMain')}</button>
                <button type="button" className="btn btn--secondary btn--sm" onClick={() => setPicks(Object.fromEntries(comparison.conflicts.map((c) => [itemKey(c), 'branch'])))}>{say('branchAllBranch')}</button>
              </div>
              <ul>
                {comparison.conflicts.map((i) => {
                  const label = nameOf(i, docs, say);
                  return (
                    <li key={itemKey(i)}>
                      <fieldset className="branches__pick" onFocus={() => setChosen(i.id)}>
                        <legend>{label}</legend>
                        {(['main', 'branch'] as const).map((side) => (
                          <label key={side}><input type="radio" name={itemKey(i)} checked={picks[itemKey(i)] === side} onChange={() => pick(i, side)} /><span>{say(side === 'main' ? 'branchKeepMain' : 'branchKeepBranch')} <small>({say(KINDS[side === 'main' ? i.mainKind! : i.kind])})</small></span></label>
                        ))}
                      </fieldset>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {plain.length > 0 && (
            <section aria-labelledby="branch-changes">
              <h3 id="branch-changes">{say('branchChanges', { count: plain.length })}</h3>
              <ul>
                {plain.map((i) => (
                  <li key={itemKey(i)}>
                    {i.group === 'nodes'
                      ? <button type="button" className="branches__item" aria-pressed={chosen === i.id} onClick={() => setChosen(i.id)}><i data-kind={i.kind} aria-hidden="true">{MARKS[i.kind]}</i><span>{nameOf(i, docs, say)}</span><small>{say(KINDS[i.kind])}</small></button>
                      : <span className="branches__item"><i data-kind={i.kind} aria-hidden="true">{MARKS[i.kind]}</i><span>{nameOf(i, docs, say)}</span><small>{say(KINDS[i.kind])}</small></span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {scene && (
          <div className="branches__views">
            {([['main', main], ['branch', branch]] as const).map(([side, doc]) => (
              <figure key={side}>
                <figcaption>{say(side === 'main' ? 'branchMain' : 'branchThis')}</figcaption>
                <View doc={doc} other={side === 'main' ? branch : main} id={sceneIn(scene.id, doc)} items={scene.items} side={side} chosen={chosen} engine={engine} say={say} />
              </figure>
            ))}
          </div>
        )}
      </div>
      <footer className="branches__foot">
        <p className="de-hint" role="status">{open ? say('branchToPick', { count: open }) : say('branchReady')}</p>
        <button type="button" className="btn btn--primary" disabled={busy || open > 0} onClick={() => onMerge(picks)}><GitMerge size={15} /><span>{say('branchMerge')}</span><ArrowRight size={14} aria-hidden="true" /></button>
      </footer>
    </>
  );
}

const sceneIn = (id: string, doc: DesignDocument): string | null => (doc.nodes[id] ? sceneOf(doc.nodes, id) : null);

/** A drawing engine that knows the pictures of both versions. */
function useEngine(main: DesignDocument, branch: DesignDocument, loadImage: (image: DesignImage) => Promise<Blob | null>): Engine | null {
  const [engine, setEngine] = useState<Engine | null>(null);
  const images = useRef<Record<string, DesignImage>>({});
  images.current = { ...main.images, ...branch.images };
  const get = useRef(loadImage);
  get.current = loadImage;
  useEffect(() => {
    let made: Engine | null = null;
    let gone = false;
    void Engine.create(async (id) => { const image = images.current[id]; return image ? get.current(image) : null; }).then((e) => { if (gone) { e.dispose(); return; } made = e; setEngine(e); }).catch(() => {});
    return () => { gone = true; made?.dispose(); };
  }, []);
  return engine;
}

/** One version of a frame, with marks around what the branch did. */
function View({ doc, other, id, items, side, chosen, engine, say }: { doc: DesignDocument; other: DesignDocument; id: string | null; items: MergeItem[]; side: Side; chosen: string | null; engine: Engine | null; say: Say }) {
  const [picture, setPicture] = useState<{ url: string; width: number; height: number; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!engine || !id) { setPicture(null); return; }
    let gone = false;
    let url = '';
    const b = engine.exportBounds(doc, id);
    const scale = Math.min(2, 900 / Math.max(b.width, b.height, 1));
    void engine.ready(doc).catch(() => {}).then(() => (gone ? null : engine.exportNode(doc, id, scale, 'png'))).then((blob) => { if (!blob || gone) return; url = URL.createObjectURL(blob); setPicture({ url, ...b }); }).catch(() => {});
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [engine, doc, id]);
  if (!id) return <p className="branches__none">{say(side === 'main' ? 'branchNotInMain' : 'branchNotInBranch')}</p>;
  if (!picture) return <p className="branches__none" role="status">{say('branchDrawing')}</p>;
  const shown = items.filter((i) => doc.nodes[i.id] && (side === 'branch' ? i.kind !== 'removed' || !!i.mainKind : i.kind !== 'added' || !other.nodes[i.id]));
  return (
    <div className="branches__view" style={{ aspectRatio: `${picture.width} / ${picture.height}` }}>
      <img src={picture.url} alt={say(side === 'main' ? 'branchPictureMain' : 'branchPictureBranch', { name: layerName(doc.nodes[id]) })} draggable={false} />
      {shown.map((i) => {
        const n = doc.nodes[i.id];
        const r = transformRect(worldMatrix(doc.nodes, n.id), { x: 0, y: 0, width: n.width, height: n.height });
        const kind = side === 'main' && i.mainKind ? i.mainKind : i.kind;
        return <span key={i.id} aria-hidden="true" className="branches__mark" data-kind={kind} data-conflict={i.conflict || undefined} data-on={chosen === i.id || undefined} style={{ left: `${((r.x - picture.x) / picture.width) * 100}%`, top: `${((r.y - picture.y) / picture.height) * 100}%`, width: `${(r.width / picture.width) * 100}%`, height: `${(r.height / picture.height) * 100}%` }}><b>{MARKS[kind]}</b></span>;
      })}
    </div>
  );
}
