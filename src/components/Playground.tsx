import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { cordPath, makeCord, stepCord } from '../utils/stringPhysics';
import type { Cord, Point } from '../utils/stringPhysics';

type Kind = 'hello' | 'tasks' | 'photo' | 'colors' | 'quote' | 'note';
interface Item {
  id: string;
  kind: Kind;
  width: number;
  tilt: number;
  /** Which side of the form it rests on, and where, from 0 to 1. */
  side: 'left' | 'right';
  at: [number, number];
  tone?: string;
}
interface Body extends Point {
  vx: number; vy: number; turn: number; spin: number; scale: number;
  goal: Point | null; wait: number; free: boolean;
}
interface Link { id: string; from: string; to: string }
interface Held { id: string; dx: number; dy: number; startX: number; startY: number; started: boolean; far: boolean }

const ITEMS: Item[] = [
  { id: 'hello', kind: 'hello', width: 216, tilt: -3, side: 'left', at: [0.12, 0.13], tone: 'marigold' },
  { id: 'tasks', kind: 'tasks', width: 238, tilt: 2, side: 'left', at: [0.78, 0.47], tone: 'mint' },
  { id: 'photo', kind: 'photo', width: 178, tilt: -2.5, side: 'left', at: [0.14, 0.92], tone: 'paper' },
  { id: 'colors', kind: 'colors', width: 226, tilt: 2.5, side: 'right', at: [0.82, 0.1], tone: 'paper' },
  { id: 'quote', kind: 'quote', width: 212, tilt: -2, side: 'right', at: [0.2, 0.5], tone: 'orchid' },
  { id: 'poster', kind: 'photo', width: 186, tilt: 3, side: 'right', at: [0.86, 0.92], tone: 'paper' },
];
// The sign-in card takes part too: 'left' and 'right' are the pins on its edges.
const LINKS: Link[] = [
  { id: 'a', from: 'hello', to: 'tasks' },
  { id: 'b', from: 'tasks', to: 'left' },
  { id: 'c', from: 'tasks', to: 'photo' },
  { id: 'd', from: 'right', to: 'quote' },
  { id: 'e', from: 'quote', to: 'colors' },
  { id: 'f', from: 'quote', to: 'poster' },
];
const GLOWS = [
  { name: 'Yellow', hex: '#FFC928' },
  { name: 'Orange', hex: '#FF5626' },
  { name: 'Pink', hex: '#EC3D96' },
  { name: 'Blue', hex: '#2653F5' },
  { name: 'Green', hex: '#14B87A' },
];
const TONES = ['cobalt', 'orchid', 'marigold', 'mint', 'vermilion'];
const MAX_NOTES = 6;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

interface PlaygroundProps {
  /** The sign-in card, which the strings are tied to. */
  card: React.RefObject<HTMLDivElement | null>;
  glow: string;
  onGlow: (hex: string) => void;
  onStart: () => void;
}

/** A tiny working canvas around the sign-in form: drag, throw, write and link. */
export default function Playground({ card, glow, onGlow, onStart }: PlaygroundProps) {
  const root = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState(ITEMS);
  const [links, setLinks] = useState(LINKS);
  const [done, setDone] = useState({ drag: false, note: false, link: false });
  const [pulling, setPulling] = useState<string | null>(null);
  const allDone = done.drag && done.note && done.link;

  const bodies = useRef(new Map<string, Body>());
  const cords = useRef(new Map<string, Cord>());
  const held = useRef<Held | null>(null);
  const pointer = useRef<Point>({ x: 0, y: 0 });
  const top = useRef(10);
  const added = useRef(0);
  const focusNext = useRef<string | null>(null);
  const live = useRef({ items, links, pulling });
  live.current = { items, links, pulling };
  const wake = useRef(() => {});

  const el = (id: string) => root.current?.querySelector<HTMLElement>(`[data-item="${id}"]`) ?? null;
  const finish = (what: keyof typeof done) =>
    setDone((d) => (d[what] ? d : { ...d, [what]: true }));

  const home = (item: Item): Point => {
    const box = card.current!.getBoundingClientRect();
    const node = el(item.id);
    const width = item.width;
    const height = node?.offsetHeight ?? 160;
    const [from, to] = item.side === 'left' ? [24, box.left - 30] : [box.right + 34, window.innerWidth - 34];
    return {
      x: from + Math.max(0, to - from - width) * item.at[0],
      y: 64 + Math.max(0, window.innerHeight - 92 - height) * item.at[1],
    };
  };

  useLayoutEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const box = card.current!.getBoundingClientRect();
    // Everything starts behind the sign-in card and flies out to its place.
    ITEMS.forEach((item, i) => {
      const goal = home(item);
      const start = still ? goal : { x: box.left + (box.width - item.width) / 2, y: box.top + box.height * 0.4 };
      bodies.current.set(item.id, {
        ...start, vx: 0, vy: 0, turn: item.tilt, spin: 0, scale: still ? 1 : 0.5,
        goal, wait: still ? 0 : 14 + i * 5, free: true,
      });
    });

    let frame = 0;
    let last = 0;
    let calm = 0;

    const pin = (id: string): Point | null => {
      const rect = card.current!.getBoundingClientRect();
      if (id === 'left') return { x: rect.left, y: rect.top + 190 };
      if (id === 'right') return { x: rect.right, y: rect.top + 190 };
      if (id === 'pointer') return pointer.current;
      const b = bodies.current.get(id);
      const node = el(id);
      if (!b || !node) return null;
      // The pin sits at the top middle and follows the card as it tilts.
      const half = node.offsetHeight / 2 - 5;
      const angle = (b.turn * Math.PI) / 180;
      return {
        x: b.x + node.offsetWidth / 2 + Math.sin(angle) * half * b.scale,
        y: b.y + node.offsetHeight / 2 - Math.cos(angle) * half * b.scale,
      };
    };

    const step = (ms: number) => {
      const dt = clamp((ms - last) / 16.7, 0.5, 2);
      last = ms;
      let motion = 0;
      const rect = card.current!.getBoundingClientRect();
      for (const item of live.current.items) {
        const b = bodies.current.get(item.id);
        const node = el(item.id);
        if (!b || !node) continue;
        const w = node.offsetWidth;
        const h = node.offsetHeight;
        const grabbed = held.current?.id === item.id && held.current.started;
        if (b.wait > 0) {
          b.wait -= dt;
          motion = 1;
        } else if (grabbed) {
          const x = pointer.current.x - held.current!.dx;
          const y = pointer.current.y - held.current!.dy;
          b.vx = b.vx * 0.55 + ((x - b.x) / dt) * 0.45;
          b.vy = b.vy * 0.55 + ((y - b.y) / dt) * 0.45;
          b.x = x;
          b.y = y;
        } else {
          if (b.goal) {
            b.vx = (b.vx + (b.goal.x - b.x) * 0.034 * dt) * 0.85 ** dt;
            b.vy = (b.vy + (b.goal.y - b.y) * 0.034 * dt) * 0.85 ** dt;
            if (Math.hypot(b.goal.x - b.x, b.goal.y - b.y) < 0.5 && Math.hypot(b.vx, b.vy) < 0.1) b.goal = null;
          } else {
            b.vx *= 0.94 ** dt;
            b.vy *= 0.94 ** dt;
            const maxX = window.innerWidth - w - 14;
            const maxY = window.innerHeight - h - 14;
            if (b.x < 14 || b.x > maxX) {
              b.x = clamp(b.x, 14, Math.max(14, maxX));
              b.vx *= -0.5;
            }
            if (b.y < 14 || b.y > maxY) {
              b.y = clamp(b.y, 14, Math.max(14, maxY));
              b.vy *= -0.5;
            }
            // A card that comes to rest behind the form slides back into view.
            const hidden = b.x + w > rect.left - 10 && b.x < rect.right + 10;
            if (hidden && Math.hypot(b.vx, b.vy) < 1.5) {
              const toLeft = b.x + w / 2 < rect.left + rect.width / 2;
              b.goal = { x: toLeft ? rect.left - w - 24 : rect.right + 24, y: b.y };
            }
          }
          b.x += b.vx * dt;
          b.y += b.vy * dt;
        }
        const lean = item.tilt + clamp(b.vx * 0.55, -13, 13);
        b.spin = (b.spin + (lean - b.turn) * 0.09 * dt) * 0.8 ** dt;
        b.turn += b.spin * dt;
        b.scale += ((b.wait > 0 ? 0.5 : grabbed ? 1.045 : 1) - b.scale) * 0.16 * dt;
        node.style.transform =
          `translate3d(${b.x.toFixed(2)}px, ${b.y.toFixed(2)}px, 0) rotate(${b.turn.toFixed(2)}deg) scale(${b.scale.toFixed(3)})`;
        motion = Math.max(motion, Math.abs(b.vx), Math.abs(b.vy), Math.abs(b.spin) * 4);
      }

      const { links: ties, pulling: from } = live.current;
      for (const tie of from ? [...ties, { id: 'pull', from, to: 'pointer' }] : ties) {
        const a = pin(tie.from);
        const b = pin(tie.to);
        const path = root.current?.querySelector(`[data-cord="${tie.id}"]`);
        if (!a || !b || !path) continue;
        let cord = cords.current.get(tie.id);
        if (!cord) cords.current.set(tie.id, cord = makeCord(a, b));
        if (still) cord = makeCord(a, b);
        // Two small steps keep a fast throw from stretching the string.
        motion = Math.max(motion, stepCord(cord, a, b, dt / 2), stepCord(cord, a, b, dt / 2));
        path.setAttribute('d', cordPath(cord));
      }
      for (const side of ['left', 'right']) {
        const at = pin(side)!;
        const dot = document.querySelector<HTMLElement>(`[data-card-pin="${side}"]`);
        if (dot) dot.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
      }

      calm = motion < 0.06 && !held.current && !from ? calm + 1 : 0;
      frame = calm > 40 ? 0 : requestAnimationFrame(step);
    };

    wake.current = () => {
      calm = 0;
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    wake.current();

    const settle = () => {
      for (const item of live.current.items) {
        const b = bodies.current.get(item.id);
        if (b?.free) b.goal = home(item);
      }
      wake.current();
    };
    const cardSize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => wake.current());
    cardSize?.observe(card.current!);
    const page = card.current!.parentElement!;
    const onScroll = () => wake.current();
    page.addEventListener('scroll', onScroll);
    window.addEventListener('resize', settle);
    return () => {
      cancelAnimationFrame(frame);
      frame = 0;
      cardSize?.disconnect();
      page.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', settle);
    };
  }, []);

  useLayoutEffect(() => {
    wake.current();
    if (!focusNext.current) return;
    el(focusNext.current)?.querySelector('textarea')?.focus({ preventScroll: true });
    focusNext.current = null;
  }, [items, links, pulling, done]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      const h = held.current;
      if (h) {
        const far = Math.hypot(e.clientX - h.startX, e.clientY - h.startY);
        if (!h.started && far > 4) {
          h.started = true;
          (document.activeElement as HTMLElement | null)?.blur?.();
          window.getSelection()?.removeAllRanges();
          const b = bodies.current.get(h.id)!;
          b.goal = null;
          b.free = false;
          el(h.id)?.setAttribute('data-held', '');
        }
        if (far > 50) h.far = true;
        wake.current();
      }
      if (live.current.pulling) {
        const over = target(e);
        root.current?.querySelectorAll('[data-over]').forEach((n) => n.removeAttribute('data-over'));
        card.current?.toggleAttribute('data-over', over === 'left' || over === 'right');
        if (over) el(over)?.setAttribute('data-over', '');
        wake.current();
      }
    };
    const target = (e: PointerEvent): string | null => {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      const item = under?.closest<HTMLElement>('[data-item]')?.dataset.item;
      if (item) return item === live.current.pulling ? null : item;
      if (!card.current?.contains(under)) return null;
      const box = card.current.getBoundingClientRect();
      return e.clientX < box.left + box.width / 2 ? 'left' : 'right';
    };
    const onUp = (e: PointerEvent) => {
      const h = held.current;
      if (h) {
        el(h.id)?.removeAttribute('data-held');
        held.current = null;
        if (h.far) finish('drag');
      }
      const from = live.current.pulling;
      if (from) {
        const to = e.type === 'pointerup' ? target(e) : null;
        root.current?.querySelectorAll('[data-over]').forEach((n) => n.removeAttribute('data-over'));
        card.current?.removeAttribute('data-over');
        const same = live.current.links.some((l) =>
          (l.from === from && l.to === to) || (l.from === to && l.to === from));
        if (to && !same) {
          const id = `link-${Date.now()}`;
          const cord = cords.current.get('pull');
          if (cord) cords.current.set(id, cord);
          setLinks((all) => [...all, { id, from, to }]);
          finish('link');
        }
        cords.current.delete('pull');
        setPulling(null);
      }
      wake.current();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  const grab = (e: React.PointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0) return;
    const at = e.target as HTMLElement;
    const b = bodies.current.get(id)!;
    e.currentTarget.style.zIndex = String(++top.current);
    if (at.closest('button') || at === document.activeElement) return;
    // Text stays clickable. Everything else starts a drag without selecting.
    if (!(at instanceof HTMLTextAreaElement)) e.preventDefault();
    pointer.current = { x: e.clientX, y: e.clientY };
    held.current = {
      id, dx: e.clientX - b.x, dy: e.clientY - b.y, startX: e.clientX, startY: e.clientY, started: false, far: false,
    };
  };

  const pull = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    pointer.current = { x: e.clientX, y: e.clientY };
    setPulling(id);
  };

  const write = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    const id = `note-${++added.current}`;
    const x = e.clientX - 98;
    const y = e.clientY - 30;
    let nearest = 'left';
    let distance = Infinity;
    bodies.current.forEach((b, other) => {
      const d = Math.hypot(b.x - x, b.y - y);
      if (d < distance) [nearest, distance] = [other, d];
    });
    bodies.current.set(id, {
      x, y, vx: 0, vy: 0, turn: -8, spin: 0, scale: 0.4, goal: null, wait: 0, free: false,
    });
    const extra = items.filter((item) => item.kind === 'note');
    const oldest = extra.length >= MAX_NOTES ? extra[0].id : null;
    if (oldest) bodies.current.delete(oldest);
    if (nearest === oldest) nearest = 'left';
    setItems((all) => [...all.filter((item) => item.id !== oldest), {
      id, kind: 'note', width: 196, tilt: added.current % 2 ? 2 : -2, side: 'left', at: [0, 0],
      tone: TONES[added.current % TONES.length],
    }]);
    setLinks((all) => [...all.filter((l) => l.from !== oldest && l.to !== oldest), { id: `to-${id}`, from: nearest, to: id }]);
    focusNext.current = id;
    finish('note');
  };

  const steps: [keyof typeof done, string][] = [
    ['drag', 'Throw a card around'],
    ['note', 'Double-click the paper'],
    ['link', 'Pull a red dot to another card'],
  ];

  const content = (item: Item) => {
    switch (item.kind) {
      case 'hello':
        return <><strong>This page is a canvas</strong><p>Grab me. Go on, throw me.</p></>;
      case 'tasks':
        return (
          <>
            <strong>{allDone ? 'You’ve got it!' : 'Try it'}</strong>
            <ul className="play-steps">
              {steps.map(([key, label]) => (
                <li key={key} data-done={done[key] || undefined}>
                  <span className="play-check">{done[key] && <Check size={12} strokeWidth={3.5} />}</span>{label}
                </li>
              ))}
            </ul>
            {allDone && (
              <button type="button" className="play-start" onClick={onStart}>
                Make it yours <ArrowRight size={14} />
              </button>
            )}
          </>
        );
      case 'photo':
        return (
          <img draggable={false} alt="" width={item.width - 18} height={item.width - 18}
            src={item.id === 'poster' ? '/posters/color-blocks.svg' : '/posters/bauhaus-arch.svg'} />
        );
      case 'colors':
        return (
          <>
            <strong>Pick a mood</strong>
            <div className="play-colors">
              {GLOWS.map(({ name, hex }) => (
                <button key={hex} type="button" tabIndex={-1} style={{ background: hex }}
                  aria-label={`${name} glow`} aria-pressed={glow === hex} onClick={() => onGlow(hex)} />
              ))}
            </div>
          </>
        );
      case 'quote':
        return <><p className="play-quote">“Less, but better.”</p><small>Dieter Rams</small></>;
      case 'note':
        return <textarea tabIndex={-1} rows={3} maxLength={160} placeholder="Write anything…" aria-label="Sticky note" />;
    }
  };

  return (
    <>
    <div ref={root} className="playground" role="group" aria-label="A small canvas to try"
      onDoubleClick={write} onWheel={(e) => { card.current!.parentElement!.scrollTop += e.deltaY; }}>
      <svg className="play-cords" aria-hidden="true">
        {links.map((l) => <path key={l.id} data-cord={l.id} />)}
        {pulling && <path data-cord="pull" className="is-pulling" />}
      </svg>
      {items.map((item) => (
        <article
          key={item.id}
          data-item={item.id}
          className={`play-card play-card--${item.kind} canvas-card--${item.tone}`}
          style={{ width: item.width }}
          onPointerDown={(e) => grab(e, item.id)}
        >
          <span className="play-pin" title="Pull to link" onPointerDown={(e) => pull(e, item.id)} />
          {content(item)}
        </article>
      ))}
    </div>
    {['left', 'right'].map((side) => (
      <span key={side} data-card-pin={side} className="play-pin play-pin--card" title="Pull to link"
        onPointerDown={(e) => pull(e, side)} />
    ))}
    </>
  );
}
