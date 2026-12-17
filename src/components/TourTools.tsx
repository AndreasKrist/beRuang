import React, { useRef, useState } from 'react';
import { ArrowRight, Check, CheckSquare, Images, MousePointer2, PenLine, Plus, Shuffle, Undo2, Workflow } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { compactStroke } from '../utils/canvasGeometry';
import { cardOrigins, palettes } from './landingProject';
import { clamp } from './tourGeometry';

type Point = [number, number];

function InkLayer({ drawing }: { drawing: boolean }) {
  const { state, addDrawing } = useWorkspace();
  const points = useRef<Point[]>([]);
  const stroke = useRef<SVGPolylineElement>(null);
  const append = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(clamp((e.clientX - rect.left) / rect.width) * 1000);
    const y = Math.round(clamp((e.clientY - rect.top) / rect.height) * 500);
    points.current.push([x, y]);
    stroke.current?.setAttribute('points', points.current.join(' '));
  };
  return (
    <svg className="tour-ink" viewBox="0 0 1000 500" preserveAspectRatio="none"
      data-drawing={drawing} aria-label="Draw on the postcard canvas"
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        points.current = [];
        append(e);
      }}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) append(e);
      }}
      onPointerUp={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        append(e);
        addDrawing({ spaceId: 'demo-design', tool: 'pen', color: '#2653f5', size: 6, points: compactStroke(points.current) });
      }}
      onLostPointerCapture={() => {
        points.current = [];
        stroke.current?.removeAttribute('points');
      }}>
      {state.drawings.filter(d => d.spaceId === 'demo-design').map(d => (
        <polyline key={d.id} points={d.points.join(' ')} stroke={d.color} strokeWidth={d.size}
          opacity={d.tool === 'highlighter' ? .34 : 1} />
      ))}
      <polyline ref={stroke} stroke="#2653f5" strokeWidth={6} />
    </svg>
  );
}

function Print({ colors: [cliff, sky, sun, foam, sea] }: { colors: string[] }) {
  return (
    <div className="scrap scrap--print" aria-hidden="true">
      <div className="scrap-paper">
        <svg viewBox="0 0 300 383" fill={sky}>
          <rect width="300" height="383" />
          <circle cx="190" cy="150" r="69" fill={sun} />
          <path d="M0 116L64 139 91 175 147 193 167 224H0Z" fill={cliff} />
          <path d="M0 205H300V383H0Z" fill={sea} />
          <path d="M0 249Q85 220 124 255T300 240V383H0Z" fill={foam} />
          <path d="M0 301Q65 256 161 306T300 288V383H0Z" fill={sea} />
          <path className="tour-sail" d="M181 221H265L246 235H198ZM225 215V117L181 215ZM231 215H264L231 147Z" fill="#fffaf0" />
          <path d="M115 135q11-4 17 6 3-14 16-15M72 105q10-5 20 8 5-11 17-10" stroke="#17171a" strokeWidth="4" fill="none" strokeLinecap="round"/>
          <text x="145" y="81" fill="#17171a" textAnchor="middle" transform="rotate(-6 145 81)">Riviera</text>
          <text x="150" y="359" fill="white" textAnchor="middle">I T A L I A</text>
        </svg>
      </div>
    </div>
  );
}

function PocketTasks() {
  const { state, updateTodo, addTodo } = useWorkspace();
  const tasks = state.todos.filter(task => task.spaceId === 'demo-design');
  const done = tasks.filter(task => task.done).length;
  const complete = done > 0 && done === tasks.length;
  return (
    <div className="pocket-tasks">
      <strong>Postcards from Italy</strong>
      <span aria-live="polite">{complete ? 'Ready for the postbox!' : `${done} of ${tasks.length} done`}</span>
      <div className="pocket-meter"><i style={{ width: (tasks.length ? done / tasks.length : 0) * 100 + '%' }} /></div>
      <div className="pocket-rows">
        {tasks.map((task, i) => (
          <label key={task.id} style={{ '--order': Math.min(i, 2) } as React.CSSProperties}>
            <input type="checkbox" checked={task.done} onChange={e => updateTodo({ ...task, done: e.target.checked })} />
            <i><Check size={16} strokeWidth={3} /></i>
            <span>{task.title}</span>
          </label>
        ))}
      </div>
      <form onSubmit={e => {
        e.preventDefault();
        const field = e.currentTarget.querySelector('input')!;
        if (field.value.trim()) addTodo('demo-design', field.value.trim(), 'medium');
        field.value = '';
      }}>
        <input aria-label="New postcard task" placeholder="Add a task" maxLength={240} />
        <button type="submit" aria-label="Add task"><Plus size="1em" strokeWidth={2.3} /></button>
      </form>
      {complete && <div className="paper-burst" aria-hidden="true">
        {Array.from({length: 22}, (_, i) => <b key={i} style={{ left: (i*37)%100+'%', animationDelay: (i%7)*.055+'s', background: palettes[0][i%5] }} />)}
      </div>}
    </div>
  );
}

const tools = [
  { name: 'Moodboard', Icon: Images, href: '#story' },
  { name: 'Canvas', Icon: Workflow, href: '#step-1' },
  { name: 'Tasks', Icon: CheckSquare, href: '#step-2' },
];

export function TourTools({ chapter }: { chapter: number }) {
  const { state, updateCanvasItem, deleteDrawing } = useWorkspace();
  const [pen, setPen] = useState(false);
  const card = state.canvasItems.find(c => c.id === cardOrigins.colors.id);
  const colors = card?.swatches ?? palettes[0];
  const lastDrawing = state.drawings.filter(d => d.spaceId === 'demo-design').at(-1);
  const shuffle = () => {
    const index = palettes.findIndex(p => p.join() === colors.join());
    if (card) updateCanvasItem({ ...card, swatches: palettes[(index + 1) % palettes.length] });
  };
  const drawing = chapter === 1 && pen;
  return (
    <>
      <div className="tour-device" inert={chapter !== 2}>
        <div className="tour-display">
          <div className="tour-bar"><img src="/beruang-icon.svg" alt="" />Postcards from Italy</div>
          <PocketTasks />
        </div>
        <div className="tour-base" />
      </div>
      <Print colors={colors} />
      <InkLayer drawing={drawing} />
      <nav className="tour-tabs" aria-label="Explore tools" inert={chapter < 0}
        style={{ '--active-tab': Math.max(0, chapter) } as React.CSSProperties}>
        {tools.map(({ name, Icon, href }, i) =>
          <a key={name} href={href} aria-current={chapter === i ? 'step' : undefined}>
            <Icon size={17} />{name}
          </a>
        )}
      </nav>
      <div className="tour-caption" inert={chapter < 0}>
        {chapter === 0 && <>
          <h2>Find your colors.</h2>
          {card ? <button onClick={shuffle}><Shuffle size={17} />Remix palette</button> : <a href="#workspace">Open demo <ArrowRight /></a>}
        </>}
        {chapter === 1 && <>
          <h2>{drawing ? 'Draw on the canvas.' : 'Drag a card.'}</h2>
          <button onClick={() => setPen(!pen)} aria-pressed={pen}>
            {drawing ? <><MousePointer2 size={17} />Move cards</> : <><PenLine size={17} />Try the pen</>}
          </button>
          {lastDrawing && <button aria-label="Undo last stroke" onClick={() => deleteDrawing(lastDrawing.id)}><Undo2 size={18}/></button>}
        </>}
        {chapter === 2 && <>
          <h2>Check it off.</h2>
          <a href="#workspace">Open full demo <ArrowRight size={17}/></a>
        </>}
      </div>
    </>
  );
}
