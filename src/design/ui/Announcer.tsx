import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { layerName } from '../actions';
import type { Editor } from '../editorStore';
import { useSay } from '../strings';
import { announce, spoken } from './announce';

/**
 * Says what is selected, which tool is on, what undo did and when saving goes wrong, for people who can't see
 * the canvas. Selections wait a moment, so passing by isn't read out.
 */
export function Announcer({ editor, trouble }: { editor: Editor; /** Something about saving that can't wait, in words. */ trouble?: string | null }) {
  const say = useSay();
  const { text, count } = useStore(spoken);
  const words = useRef(say);
  words.current = say;
  useEffect(() => {
    let timer = 0;
    announce('');
    const stop = editor.store.subscribe((s, old) => {
      if (s.busy || (s.selection === old.selection && s.tool === old.tool)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { selection, tool, doc } = editor.state;
        const names = selection.map((id) => doc.nodes[id]).filter(Boolean).map(layerName);
        announce(tool !== 'select' ? words.current('toolNow', { tool: words.current(tool) }) : !names.length ? words.current('nothingPicked') : names.length === 1 ? words.current('pickedOne', { name: names[0] }) : words.current('pickedMany', { count: names.length }));
      }, 250);
    });
    editor.onStep = (kind, changed) => {
      // This says more than the selection that came back with it.
      window.clearTimeout(timer);
      const [undo, layers] = [kind === 'undo', changed?.length ?? 0];
      if (!changed) announce(words.current(undo ? 'undoNone' : 'redoNone'));
      else if (layers === 1) announce(words.current(undo ? 'undoOne' : 'redoOne', { name: layerName(changed[0]) }));
      else announce(words.current(undo ? 'undoMany' : 'redoMany', { count: layers }));
    };
    return () => { stop(); editor.onStep = null; window.clearTimeout(timer); };
  }, [editor]);
  const before = useRef(trouble);
  useEffect(() => {
    if (trouble) announce(trouble); else if (before.current) announce(words.current('saved'));
    before.current = trouble;
  }, [trouble]);
  // The same words twice in a row are only read again when something about them changed.
  return <p className="sr-only" role="status" aria-live="polite">{text && count % 2 ? `${text}\u00a0` : text}</p>;
}
