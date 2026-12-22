import { useState } from 'react';
import { TRACE_KINDS, type TraceKind } from '../model/trace';
import { Section } from './controls';
import type { Part } from './PropertiesPanel';

/** Turns a picture into shapes. */
export function TraceSettings({ say, nodes, onTrace }: Pick<Part, 'say' | 'nodes'> & { onTrace: (id: string, kind: TraceKind, colors: number) => Promise<boolean> }) {
  const [kind, setKind] = useState<TraceKind>('art');
  const [colors, setColors] = useState(TRACE_KINDS.art.colors);
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const run = async () => {
    setState('busy');
    const done = await onTrace(nodes[0].id, kind, colors).catch(() => false);
    setState(done ? 'ready' : 'failed');
  };
  return (
    <Section title={say('trace')}>
      <div className="de-pills" role="group" aria-label={say('trace')}>
        {([['logo', 'traceLogo'], ['art', 'traceArt'], ['photo', 'tracePhoto']] as const).map(([id, key]) => (
          <button key={id} type="button" aria-pressed={kind === id} onClick={() => { setKind(id); setColors(TRACE_KINDS[id].colors); }}>{say(key)}</button>
        ))}
      </div>
      <label className="de-range"><span>{say('traceColors')} ({colors})</span><input type="range" min={2} max={32} step={1} value={colors} onChange={(e) => setColors(Number(e.target.value))} /></label>
      <button type="button" className="btn btn--secondary btn--sm btn--full" disabled={state === 'busy'} onClick={() => void run()}>{say(state === 'busy' ? 'traceBusy' : 'traceRun')}</button>
      <p className="de-hint" role={state === 'failed' ? 'alert' : undefined}>{say(state === 'failed' ? 'traceFailed' : 'traceHint')}</p>
    </Section>
  );
}
