import { useEffect, useRef, useState } from 'react';
import { layerName } from '../actions';
import type { Editor } from '../editorStore';
import { useSay } from '../strings';

/** Says what is selected, and which tool is on, for people who can't see the canvas. Waits a moment, so passing by isn't read out. */
export function Announcer({ editor }: { editor: Editor }) {
  const say = useSay();
  const [text, setText] = useState('');
  const words = useRef(say);
  words.current = say;
  useEffect(() => {
    let timer = 0;
    const stop = editor.store.subscribe((s, old) => {
      if (s.busy || (s.selection === old.selection && s.tool === old.tool)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { selection, tool, doc } = editor.state;
        const names = selection.map((id) => doc.nodes[id]).filter(Boolean).map(layerName);
        setText(tool !== 'select' ? words.current('toolNow', { tool: words.current(tool) }) : !names.length ? words.current('nothingPicked') : names.length === 1 ? words.current('pickedOne', { name: names[0] }) : words.current('pickedMany', { count: names.length }));
      }, 250);
    });
    return () => { stop(); window.clearTimeout(timer); };
  }, [editor]);
  return <p className="sr-only" role="status" aria-live="polite">{text}</p>;
}
