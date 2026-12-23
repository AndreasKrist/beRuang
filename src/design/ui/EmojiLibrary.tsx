import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../actions';
import { readSvg } from '../engine/svgImport';
import { englishWords } from '../model/icons';
import { useSay, type StringKey } from '../strings';
import { focusCanvas } from './controls';

/* Noto Emoji, one file per group, fetched the first time a group is opened. */
const files = import.meta.glob<string>(['../assets/emoji/*.txt', '!../assets/emoji/LICENSE.txt'], { query: '?url', import: 'default', eager: true });
const GROUPS: [string, StringKey][] = [['smileys', 'emSmileys'], ['people', 'emPeople'], ['nature', 'emNature'], ['food', 'emFood'], ['travel', 'emTravel'], ['activities', 'emActivities'], ['objects', 'emObjects'], ['symbols', 'emSymbols']];
interface Entry { emoji: string; name: string; words: string; svg: string }
const loaded = new Map<string, Promise<Entry[]>>();
function load(group: string): Promise<Entry[]> {
  const found = loaded.get(group) ?? fetch(files[`../assets/emoji/${group}.txt`]).then(async (r) => {
    if (!r.ok) throw new Error('no-emoji');
    return (await r.text()).split('\n').filter(Boolean).map((l) => { const [emoji, name, words, ...svg] = l.split('|'); return { emoji, name, words: `${name} ${words}`.toLowerCase(), svg: svg.join('|') }; });
  });
  loaded.set(group, found);
  found.catch(() => loaded.delete(group));
  return found;
}

export function EmojiLibrary({ actions, query, readOnly }: { actions: Actions; query: string; readOnly?: boolean }) {
  const say = useSay();
  const [group, setGroup] = useState('smileys');
  const [list, setList] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const words = query.toLowerCase().trim();
  // A search looks everywhere, once there is something to look for.
  const wanted = words.length > 1 ? 'all' : group;
  useEffect(() => {
    let live = true;
    setList(null);
    setFailed(false);
    (wanted === 'all' ? Promise.all(GROUPS.map(([g]) => load(g))).then((l) => l.flat()) : load(wanted)).then((l) => { if (live) setList(l); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [wanted]);
  const found = useMemo(() => {
    if (!list || !words) return list ?? [];
    const each = words.split(/\s+/).map((w) => [w, ...englishWords(w)]);
    return list.filter((e) => each.every((any) => any.some((w) => e.words.includes(w) || e.emoji === w))).slice(0, 160);
  }, [list, words]);
  return (
    <div className="de-library">
      {wanted !== 'all' && (
        <div className="de-pills" role="group" aria-label={say('emojiGroup')}>
          {GROUPS.map(([g, key]) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>{say(key)}</button>)}
        </div>
      )}
      {failed && <p className="de-hint" role="alert">{say('libraryLoadFailed')}</p>}
      {!list && !failed && <p className="de-hint" role="status">{say('waitEmoji')}</p>}
      {list && !found.length && <p className="de-hint">{say('nothingFound')}</p>}
      <ul className="de-tiles de-tiles--icons">
        {found.map((e) => (
          <li key={e.emoji}>
            <button type="button" disabled={readOnly} title={e.name} aria-label={say('insertTemplate', { name: e.name })} onClick={() => { const drawing = readSvg(e.svg); if (drawing) { actions.addDrawing(drawing, e.name); focusCanvas(); } }}>
              <img src={`data:image/svg+xml,${encodeURIComponent(e.svg)}`} alt="" loading="lazy" draggable={false} />
            </button>
          </li>
        ))}
      </ul>
      <p className="de-hint">{say('emojiHint')}</p>
    </div>
  );
}
