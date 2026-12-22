import { ColorPicker } from './ColorPicker';
import { watchMedia } from '../utils/media';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, Play } from 'lucide-react';
import { useWorkspace } from '../store/WorkspaceContext';
import { cardOrigins, palettes } from './landingProject';
import { between, clamp, keepOnScreen, pieces, tourFrame, wireControls, type Pose } from './tourGeometry';
import { TourTools } from './TourTools';

const chapters = [
  {
    name: 'Moodboard',
    title: 'Find your colors.',
    body: 'Pin a photo that catches your eye. Keep color palettes and visual references together on a moodboard for your next project.',
  },
  {
    name: 'Canvas',
    title: 'Connect the dots.',
    body: 'Spread your ideas across an infinite canvas. Sketch over images, highlight details, and draw connections between cards.',
  },
  {
    name: 'Tasks',
    title: 'Make it happen.',
    body: 'Turn a rough idea into a checklist. Link your notes to the original photos, sketches, and quotes so you can always trace it back.',
  },
];


type CardKey = keyof typeof cardOrigins;
type Drag = { key: CardKey; x: number; y: number; dx: number; dy: number };

function Scrap({ name, children }: { name: CardKey; children: React.ReactNode }) {
  return (
    <div className={'scrap scrap--' + name}>
      <div className="scrap-grip" data-card={name}>
        <div className="scrap-paper">{children}</div>
      </div>
    </div>
  );
}

function Collage({ chapter }: { chapter: number }) {
  const { state, updateCanvasItem } = useWorkspace();
  const swatch = state.canvasItems.find(c => c.id === cardOrigins.colors.id);
  const note = state.canvasItems.find(c => c.id === cardOrigins.note.id);
  const colors = swatch?.swatches ?? palettes[0];
  return (
    <div className="scraps">
      <svg className="story-wires" aria-hidden="true">
        <path pathLength="1" /><path pathLength="1" /><path pathLength="1" />
      </svg>
      <Scrap name="photo">
        <img src="/landing/riviera.webp" width="720" height="720" fetchPriority="high" alt="" draggable="false" />
        <span className="photo-tape" />
        <svg className="photo-flower" viewBox="-55 -55 110 110">
          {['white', '#ff91c9'].map((fill, i) => (
            <g key={fill} fill={fill} stroke={fill} strokeWidth={i ? 0 : 9}>
              {Array.from({ length: 9 }, (_, n) => (
                <ellipse key={n} cy="-28" rx="13" ry="21" transform={`rotate(${40*n})`} />
              ))}
            </g>
          ))}
          <g transform="rotate(17)" fill="none" stroke="#16161a" strokeWidth="4" strokeLinecap="round">
            <circle r="24" fill="#ffce33" />
            <path d="M-7 -9v6 M7 -9v6 M-11 5Q0 19 11 5"/>
          </g>
        </svg>
      </Scrap>
      <Scrap name="note">
        {chapter === 1 && note ? <>
          <span className="thumbtack" />
          <textarea aria-label="Postcard sticky note" value={note.content} maxLength={5000}
            onChange={e => updateCanvasItem({ ...note, content: e.target.value })} />
        </> : <>
          <span className="thumbtack" />
          <span>Make more<br />cool stuff!</span>
          <svg width="34%" viewBox="0 0 70 49" fill="none" stroke="#fa462a" strokeWidth="5" strokeLinecap="round">
            <path d="M35 44C-24 10 17-11 34 16C61-16 83 9 36 43L31 47" />
          </svg>
        </>}
      </Scrap>
      <Scrap name="colors">
        {colors.map((color, i) => (
          <span key={i} style={{ backgroundColor: color }}>
            {chapter === 0 && swatch && <ColorPicker aria-label={`Edit palette color ${i + 1}`} value={color}
              onChange={next => updateCanvasItem({ ...swatch, swatches: colors.map((c, j) => i === j ? next : c) })} />}
          </span>
        ))}
      </Scrap>
      <Scrap name="bear">
        <svg className="pencil-line" viewBox="0 0 212 85" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round">
          <path pathLength="1" d="M5 53C52 95 112 62 107 28C101-14 43 29 84 54C124 80 166 26 207 34" />
        </svg>
        <img src="/landing/artist.webp" width="720" height="720" alt="" draggable="false" />
      </Scrap>
    </div>
  );
}

function Doodles() {
  return (
    <div className="hero-doodles" aria-hidden="true">
      <div className="drag-hint">
        <svg viewBox="0 0 92 59" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" fill="none">
          <path d="M86 52C57 61 34 38 48 27C63 16 67 44 43 44Q14 44 9 6M4 21L9 5L23 16" />
        </svg>
        Drag me!
      </div>
    </div>
  );
}

export function ScrollFeatureStory({ onStart, label = 'Start for free' }: { onStart: () => void; label?: string }) {
  const track = useRef<HTMLElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const [chapter, setChapter] = useState(-1);

  const { state, updateCanvasItem } = useWorkspace();
  const { canvasItems, connections } = state;

  useLayoutEffect(() => {
    const root = track.current!;
    const stage = scene.current!;
    const scraps = pieces.map(key => stage.querySelector<HTMLElement>('.scrap--' + key)!);
    const wires = stage.querySelectorAll<SVGPathElement>('.story-wires path');
    const chips = stage.querySelectorAll<HTMLElement>('.scrap--colors span');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const phone = window.matchMedia('(max-width: 740px)');
    const cards = new Map(canvasItems.map(c => [c.id, c]));
    const ids = Object.values(cardOrigins).map(c => c.id);
    const links = connections.filter(c => ids.includes(c.fromId) && ids.includes(c.toId));
    let frame = 0;
    let distance = 0;
    let w = 0, h = 0;
    let last = -1;
    let drag: Drag | null = null;
    let widths: number[] = [];

    function paint(force = false) {
      frame = 0;
      const p = distance > 0 ? 3.22 * clamp(-root.getBoundingClientRect().top / distance) : 0;
      if (!force && last === p) return;
      last = p;
      const { screen, position, portrait, handheld, scatter, finish } = tourFrame(w, h, phone.matches, p);
      const area = Object.entries(screen);
      for (const [key, value] of area) stage.style.setProperty('--device-' + key, value + 'px');
      const canvas = scatter * (1 - finish);
      const enter = between(p, .38, .92);
      const phase = p < .62 ? -1 : p < 1.5 ? 0 : p < 2.54 ? 1 : 2;
      setChapter(phase);
      stage.style.setProperty('--exit', String(between(p, 0, .58)));
      stage.style.setProperty('--enter', String(enter));
      stage.style.setProperty('--phone', String(portrait));
      stage.style.setProperty('--canvas', String(canvas));
      stage.style.setProperty('--tasks', String(between(p, 2.53, 2.99)));
      stage.style.setProperty('--sail', String(between(p, .59, 1.4)));
      chips.forEach((chip, i) => {
        const fan = between(p, .12, .58) - between(p, .58 + i * .056, .78 + i * .056);
        chip.style.translate = `${(i - 2) * 42 * fan}% ${-fan * (116 - 17 * Math.abs(2 - i))}%`;
        chip.style.rotate = `${(i - 2) * 14 * fan}deg`;
      });
      const anchors = new Map<string, Pose>();
      pieces.forEach((key, i) => {
        const element = scraps[i];
        const item = position(key);
        if (key !== 'print') {
          const origin = cardOrigins[key];
          const card = cards.get(origin.id);
          if (card) {
            const dx = (card.x - origin.x) * screen.width / 1000 + (drag?.key === key ? drag.dx : 0);
            const dy = (card.y - origin.y) * screen.height / 500 + (drag?.key === key ? drag.dy : 0);
            const spot = keepOnScreen(key, item, screen, dx, dy);
            item.x += (spot.x - item.x) * canvas;
            item.y += (spot.y - item.y) * canvas;
            anchors.set(card.id, item);
          }
          element.style.visibility = !card && p >= .96 ? 'hidden' : '';
        }
        element.style.transform = `translate3d(${item.x}px,${item.y}px,0) translate(-50%, -50%)`;
        element.style.setProperty('--angle', item.angle + 'deg');
        element.style.setProperty('--zoom', String(item.width / widths[i]));
      });
      wires.forEach((path, index) => {
        const link = links[index];
        const a = link && anchors.get(link.fromId);
        const b = link && anchors.get(link.toId);
        if (!a || !b) { path.removeAttribute('d'); return; }
        const route = link.fromId === cardOrigins.photo.id ? 'top' :
          link.fromId === cardOrigins.bear.id ? 'bottom' : 'side';
        const controls = wireControls(a, b, screen, handheld, route);
        path.setAttribute('d', `M${a.x} ${a.y} C${controls.join(' ')} ${b.x} ${b.y}`);
        const drawn = between(p, 1.36 + index*.13, 1.82 + index*.12);
        path.style.strokeDashoffset = String(1 - drawn * (1 - finish));
      });
    }

    function resize() {
      w = stage.clientWidth;
      h = stage.clientHeight;
      const scenes = [0, 1, 2, 3].map(p => tourFrame(w, h, phone.matches, p));
      widths = pieces.map(key => Math.max(1, ...scenes.map(s => s.position(key).width)));
      scraps.forEach((scrap, i) => { scrap.style.fontSize = widths[i] + 'px'; });
      distance = reduced.matches ? 0 : root.offsetHeight - stage.parentElement!.offsetHeight;
      paint(true);
    }
    function schedule() {
      if (!frame && distance > 0) frame = requestAnimationFrame(() => paint());
    }

    // Dragging the opening artwork is playful. On the canvas, commit the
    // movement once, in the same world coordinates the full demo uses.
    function start(e: PointerEvent) {
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element)) return;
      if (e.target.closest('textarea,input,button')) return;
      const grip = e.target.closest<HTMLElement>('[data-card]');
      if (!grip || (last >= .62 && (last < 1.5 || last > 2.54))) return;
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('is-dragging');
      drag = { key: grip.dataset.card as CardKey, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    }
    function move(e: PointerEvent) {
      if (drag && e.target instanceof HTMLElement && e.target.hasPointerCapture(e.pointerId)) {
        drag.dx = e.clientX - drag.x;
        drag.dy = e.clientY - drag.y;
        if (last < .62) e.target.style.translate = `${drag.dx}px ${drag.dy}px`;
        else paint(true);
      } else if (e.pointerType === 'mouse' && !e.buttons && !reduced.matches && last < .6) {
        stage.style.setProperty('--mx', String(e.clientX / window.innerWidth - .5));
        stage.style.setProperty('--my', String(e.clientY / window.innerHeight - .5));
      }
    }
    function release(e: PointerEvent) {
      const grip = e.target;
      if (!drag || !(grip instanceof HTMLElement) || !grip.classList.contains('is-dragging')) return;
      grip.classList.remove('is-dragging');
      grip.style.translate = '';
      const { key, dx, dy } = drag;
      drag = null;
      const origin = cardOrigins[key];
      const card = cards.get(origin.id);
      if (!card || last < 1.5 || last > 2.54 || (!dx && !dy)) return;
      const { screen, canvas } = tourFrame(w, h, phone.matches, 2);
      const base = canvas[key];
      const spot = keepOnScreen(key, base, screen, dx + (card.x - origin.x) * screen.width / 1000,
        dy + (card.y - origin.y) * screen.height / 500);
      updateCanvasItem({ ...card,
        x: origin.x + Math.round((spot.x - base.x) * 1000 / screen.width),
        y: origin.y + Math.round((spot.y - base.y) * 500 / screen.height),
      });
    }

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(stage);
    observer?.observe(root);
    if (!observer) window.addEventListener('resize', resize);
    const stopMotion = watchMedia(reduced, resize);
    const stopPhone = watchMedia(phone, resize);
    window.addEventListener('scroll', schedule, { passive: true });
    stage.addEventListener('pointerdown', start);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('lostpointercapture', release);
    resize();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(frame);
      stopMotion();
      stopPhone();
      window.removeEventListener('scroll', schedule);
      stage.removeEventListener('pointerdown', start);
      stage.removeEventListener('pointermove', move);
      stage.removeEventListener('lostpointercapture', release);
    };
  }, [canvasItems, connections, updateCanvasItem]);

  return (
    <>
      <section ref={track} className="landing-track" aria-label="Explore beRuang">
        <div className="landing-pin">
          <div ref={scene} className="landing-scene" data-chapter={chapter}>
            <TourTools chapter={chapter} />
            <Collage chapter={chapter} />
            <Doodles />
            <div className="hero-copy" inert={chapter !== -1}>
              <h1>
                <svg className="hero-sparkle" aria-hidden="true" viewBox="0 0 86 80" stroke="#181818" strokeWidth="3" strokeLinejoin="round">
                  <path fill="#ffca25" d="M37 4Q38 35 64 39Q37 42 33 74Q31 44 5 40Q32 35 37 4Z" />
                  <path fill="#ffca25" d="M71 2Q71 16 83 18Q71 20 70 33Q69 21 58 18Q69 15 71 2Z" />
                </svg>
                <svg className="hero-rays" aria-hidden="true" viewBox="0 0 62 64" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round">
                  <path d="M5 28L13 5M24 38L49 15M34 54L57 51" />
                </svg>
                Give your ideas<br />room to <span>play.
                <svg viewBox="0 0 240 26" fill="none" aria-hidden="true">
                  <path pathLength="1" d="M5 18Q102 -2 233 13Q127 10 53 22" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span></h1>
              <p>A creative space for your notes, sketches, and moodboards. All on one infinite canvas.</p>
              <div className="hero-actions">
                <button type="button" className="landing-button" onClick={onStart}>{label} <ArrowRight size={21} /></button>
                <a href="#workspace" className="landing-button landing-button--light"><Play size={16} fill="currentColor" />Try live demo</a>
              </div>
            </div>
            <a className="hero-scroll" href="#story" inert={chapter !== -1}>Scroll to explore <ArrowDown size={18} /></a>

          </div>
        </div>
        <div className="story-marker" id="story" />
        <div className="story-marker" id="step-1" />
        <div className="story-marker" id="step-2" />
      </section>
      <section className="story-static landing-container">
        {chapters.map(({ name, title, body }) => (
          <div key={name}><h2>{title}</h2><p>{body}</p></div>
        ))}
      </section>
    </>
  );
}
