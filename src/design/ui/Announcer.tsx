import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { layerName } from '../actions';
import type { Editor } from '../editorStore';
import type { DesignNode } from '../model/types';
import { useSay, type StringKey } from '../strings';
import { announce, spoken } from './announce';

/** Size and place tell two layers with the same name apart. */
const placeOf = (n: DesignNode) => ({ width: Math.round(n.width), height: Math.round(n.height), x: Math.round(n.x), y: Math.round(n.y) });

/**
 * Says what is selected, which tool is on, what undo did and when saving goes wrong, for people who can't see
 * the canvas. While something is being dragged it waits, so what is only passed by isn't read out; after that it
 * always says what is selected now.
 */
export function Announcer({ editor, trouble }: { editor: Editor; /** Something about saving that can't wait, in words. */ trouble?: string | null }) {
  const say = useSay();
  const { text, count } = useStore(spoken);
  const words = useRef(say);
  words.current = say;
  useEffect(() => {
    let held = false;
    let said = editor.state;
    announce('');
    const tell = () => {
      const now = editor.state;
      if (held || now.busy || (now.selection === said.selection && now.tool === said.tool)) return;
      const switched = now.tool !== said.tool && now.tool !== 'select';
      said = now;
      const names = now.selection.map((id) => now.doc.nodes[id]).filter(Boolean).map(layerName);
      announce(switched ? words.current('toolNow', { tool: words.current(now.tool as StringKey) }) : !names.length ? words.current('nothingPicked') : names.length === 1 ? words.current('pickedOne', { name: names[0], ...placeOf(now.doc.nodes[now.selection[0]]) }) : words.current('pickedMany', { count: names.length }));
    };
    const stop = editor.store.subscribe(tell);
    const hold = () => { held = true; };
    const release = () => { held = false; tell(); };
    window.addEventListener('pointerdown', hold, true);
    // The canvas hears about it first and finishes what it was doing.
    for (const end of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(end, release);
    editor.onStep = (kind, changed) => {
      // This says more than the selection that came back with it.
      said = editor.state;
      const [undo, layers] = [kind === 'undo', changed?.length ?? 0];
      if (!changed) announce(words.current(undo ? 'undoNone' : 'redoNone'));
      else if (layers === 1) announce(words.current(undo ? 'undoOne' : 'redoOne', { name: layerName(changed[0]) }));
      else announce(words.current(undo ? 'undoMany' : 'redoMany', { count: layers }));
    };
    return () => {
      stop();
      editor.onStep = null;
      window.removeEventListener('pointerdown', hold, true);
      for (const end of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(end, release);
    };
  }, [editor]);
  const before = useRef(trouble);
  useEffect(() => {
    if (trouble) announce(trouble); else if (before.current) announce(words.current('saved'));
    before.current = trouble;
  }, [trouble]);
  // The same words twice in a row are only read again when something about them changed.
  return <p className="sr-only" role="status" aria-live="polite">{text && count % 2 ? `${text}\u00a0` : text}</p>;
}
