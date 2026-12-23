import { ChevronLeft, ChevronRight, Shuffle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../actions';
import { insertPeep, PEEP_COLORS, PEEP_PARTS, peepBox, peepColor, peepHeight, piecesOfPeep, readPeeps, somePeep, type Peep, type PeepColors, type PeepPart, type PeepPose, type PeepSet } from '../model/peeps';
import { useSay, type StringKey } from '../strings';
import { focusCanvas, IconButton, Popover } from './controls';
import { ColorArea, useUsedColors } from './PaintEditor';

/* Open Peeps by Pablo Stanley (CC0). The heads are one file, the bodies one for each pose. */
const files = import.meta.glob<string>(['../assets/peeps/*.txt', '!../assets/peeps/LICENSE.txt'], { query: '?url', import: 'default', eager: true });
const loaded = new Map<string, Promise<Partial<PeepSet>>>();
function load(file: string): Promise<Partial<PeepSet>> {
  const found = loaded.get(file) ?? fetch(files[`../assets/peeps/${file}.txt`]).then(async (r) => { if (!r.ok) throw new Error('no-peeps'); return readPeeps(await r.text()); });
  loaded.set(file, found);
  found.catch(() => loaded.delete(file));
  return found;
}

const POSES: [PeepPose, StringKey][] = [['bust', 'peepBust'], ['standing', 'peepStanding'], ['sitting', 'peepSitting']];
const PART_NAMES: Record<PeepPart, StringKey> = { body: 'peepBody', hair: 'peepHair', face: 'peepFace', beard: 'peepBeard', glasses: 'peepGlasses' };
const COLOR_NAMES: Record<keyof PeepColors, StringKey> = { line: 'peepLine', skin: 'peepSkin', clothes: 'peepClothes' };

function Picture({ set, peep, colors }: { set: PeepSet; peep: Peep; colors: PeepColors }) {
  const box = useMemo(() => peepBox(set, peep), [set, peep]);
  const edge = Math.max(box.width, box.height) * 0.04;
  return (
    <svg viewBox={`${box.x - edge} ${box.y - edge} ${box.width + edge * 2} ${box.height + edge * 2}`} aria-hidden="true">
      {piecesOfPeep(set, peep).flatMap(({ part, drawing }) => drawing.paths.map((p, i) => <path key={`${part}${i}`} d={p.d} fillRule="evenodd" fill={peepColor(part, p.color, colors)} />))}
    </svg>
  );
}

/** Put a person together, or pick one that is there, and add it as vectors. */
export function PeepsLibrary({ actions, readOnly }: { actions: Actions; readOnly?: boolean }) {
  const say = useSay();
  const used = useUsedColors(actions.editor);
  const [pose, setPose] = useState<PeepPose>('bust');
  const [set, setSet] = useState<PeepSet | null>(null);
  const [failed, setFailed] = useState(false);
  const [peep, setPeep] = useState<Peep | null>(null);
  const [colors, setColors] = useState<PeepColors>(PEEP_COLORS);
  const [picking, setPicking] = useState<{ which: keyof PeepColors; anchor: HTMLElement } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    Promise.all([load('head'), load(pose)]).then(([head, body]) => {
      if (!live) return;
      const next = { ...head, ...body } as PeepSet;
      setSet(next);
      setPeep((old) => (old ? { ...old, body: old.body % next.body.length } : somePeep(next, 3)));
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [pose]);
  const crowd = useMemo(() => (set ? Array.from({ length: Math.max(12, set.body.length) }, (_, i) => somePeep(set, i + 1 + round * 97, i % set.body.length)) : []), [set, round]);
  if (failed) return <div className="de-library"><p className="de-hint" role="alert">{say('libraryLoadFailed')}</p></div>;
  if (!set || !peep) return <div className="de-library"><p className="de-hint" role="status">{say('waitPeople')}</p></div>;
  const step = (part: PeepPart, by: number) => {
    // Beards and glasses can also be left out.
    const [first, count] = [part === 'beard' || part === 'glasses' ? -1 : 0, set[part].length];
    const size = count - first;
    setPeep({ ...peep, [part]: ((peep[part] - first + by + size) % size) + first });
  };
  const add = (which: Peep) => {
    const { parentId, x, y, space } = actions.spot();
    const box = peepBox(set, which);
    const height = peepHeight(box, space);
    actions.editor.edit((e) => [insertPeep(e, set, which, colors, parentId, Math.round(x - (box.width / box.height) * height / 2), Math.round(y - height / 2), height)]);
    focusCanvas();
  };
  return (
    <div className="de-library de-peeps">
      <div className="de-pills" role="group" aria-label={say('peepPose')}>
        {POSES.map(([id, key]) => <button key={id} type="button" aria-pressed={pose === id} onClick={() => setPose(id)}>{say(key)}</button>)}
      </div>
      <div className="de-peeps__maker">
        <Picture set={set} peep={peep} colors={colors} />
        <div>
          {PEEP_PARTS.map((part) => (
            <div key={part} className="de-peeps__part" role="group" aria-label={say(PART_NAMES[part])}>
              <IconButton label={`${say(PART_NAMES[part])}: ${say('previous')}`} onClick={() => step(part, -1)}><ChevronLeft size={14} /></IconButton>
              <span aria-live="polite">{say(PART_NAMES[part])} {peep[part] + 1}</span>
              <IconButton label={`${say(PART_NAMES[part])}: ${say('next')}`} onClick={() => step(part, 1)}><ChevronRight size={14} /></IconButton>
            </div>
          ))}
        </div>
      </div>
      <div className="de-paint-row">
        {(['line', 'skin', 'clothes'] as const).map((k) => <button key={k} type="button" className="de-chip" aria-label={say(COLOR_NAMES[k])} title={say(COLOR_NAMES[k])} aria-expanded={picking?.which === k} style={{ background: colors[k] }} onClick={(e) => setPicking(picking?.which === k ? null : { which: k, anchor: e.currentTarget })} />)}
        <IconButton label={say('peepShuffle')} onClick={() => setPeep(somePeep(set, Math.floor(Math.random() * 1e6)))}><Shuffle size={15} /></IconButton>
      </div>
      {picking && <Popover anchor={picking.anchor} label={say(COLOR_NAMES[picking.which])} onClose={() => setPicking(null)}><ColorArea color={colors[picking.which]} opacity={1} used={used} solidOnly onChange={(c) => setColors((old) => ({ ...old, [picking.which]: c }))} /></Popover>}
      <button type="button" className="btn btn--primary btn--sm btn--full" disabled={readOnly} onClick={() => add(peep)}>{say('peepAdd')}</button>
      <ul className="de-tiles de-tiles--pictures">
        {crowd.map((p, i) => <li key={i}><button type="button" disabled={readOnly} aria-label={say('peepAddNumber', { n: i + 1 })} onClick={() => { setPeep(p); add(p); }}><span className="de-mockup"><Picture set={set} peep={p} colors={colors} /></span></button></li>)}
      </ul>
      <button type="button" className="btn btn--secondary btn--sm btn--full" onClick={() => setRound((n) => n + 1)}>{say('peepOthers')}</button>
      <p className="de-hint">{say('peepHint')}</p>
    </div>
  );
}
