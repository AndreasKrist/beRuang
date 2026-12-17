import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  BookOpen,
  Check,
  CheckSquare,
  FileText,
  Highlighter,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  MousePointer2,
  PenTool,
  Sparkles,
} from 'lucide-react';

interface StoryChapter {
  id: string;
  num: string;
  tabLabel: string;
  accent: 'cobalt' | 'vermilion' | 'marigold' | 'mint' | 'orchid';
  title: string;
  body: string;
  nextHint: string;
  restProgress: number;
}

const CHAPTERS: StoryChapter[] = [
  {
    id: 'canvas',
    num: '01',
    tabLabel: 'Canvas & wires',
    accent: 'cobalt',
    title: 'Spread ideas out and wire them together.',
    body: 'Drop sticky notes, color palettes, and briefs onto an infinite dot-grid room, then connect related cards with labeled wires.',
    nextHint: 'Keep scrolling to sketch right on top',
    restProgress: 0.19,
  },
  {
    id: 'sketch',
    num: '02',
    tabLabel: 'Freehand pen',
    accent: 'vermilion',
    title: 'Draw, circle, and highlight straight on the board.',
    body: 'Switch to Pen or Highlighter to circle references, trace layouts, and call out changes without leaving your workspace.',
    nextHint: 'Next: see the same space as a moodboard wall',
    restProgress: 0.39,
  },
  {
    id: 'moodboard',
    num: '03',
    tabLabel: 'Moodboard',
    accent: 'orchid',
    title: 'Flip into a Pinterest-style visual wall.',
    body: 'Every image and swatch card arranges into a clean masonry gallery you can filter by tag and jump back to on canvas.',
    nextHint: 'Next: turn visual ideas into notes & checklists',
    restProgress: 0.58,
  },
  {
    id: 'notes',
    num: '04',
    tabLabel: 'Notes & tasks',
    accent: 'mint',
    title: 'Write notes with live checklists that stay linked.',
    body: 'Turn rough references into structured briefs and check off action items while keeping every note wired to its source card.',
    nextHint: 'Next: collect quotes side-by-side with sources',
    restProgress: 0.79,
  },
  {
    id: 'commonplace',
    num: '05',
    tabLabel: 'Commonplace',
    accent: 'marigold',
    title: 'Keep every quote paired with where you found it.',
    body: 'Save passages, thoughts, and references with author, book, and link right beside them — synced live across phone and laptop.',
    nextHint: 'Scroll down to test the real interactive app',
    restProgress: 0.96,
  },
];

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function seg(p: number, start: number, end: number): number {
  if (end <= start) return p >= end ? 1 : 0;
  return clamp01((p - start) / (end - start));
}

function easeOutCubic(t: number): number {
  const c = clamp01(t);
  return 1 - Math.pow(1 - c, 3);
}

function activeChapterIndex(p: number): number {
  if (p < 0.22) return 0;
  if (p < 0.44) return 1;
  if (p < 0.66) return 2;
  if (p < 0.84) return 3;
  return 4;
}

/** Interpolate a point along a polyline so the floating stylus tracks the ink tip live */
function samplePolyline(pts: [number, number][], t: number): [number, number] {
  const clamped = clamp01(t);
  if (pts.length === 0) return [0, 0];
  if (clamped <= 0) return pts[0];
  if (clamped >= 1) return pts[pts.length - 1];
  const scaled = clamped * (pts.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const a = pts[idx];
  const b = pts[Math.min(pts.length - 1, idx + 1)];
  return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
}

const HIGHLIGHT_TRAIL: [number, number][] = [
  [54, 138],
  [120, 136],
  [192, 138],
  [234, 136],
];

const INK_LOOP_TRAIL: [number, number][] = [
  [456, 36],
  [578, 34],
  [606, 98],
  [582, 174],
  [444, 184],
  [338, 166],
  [324, 96],
  [364, 42],
  [448, 38],
  [404, 212],
  [310, 268],
];

const CHECKLIST_ITEMS = [
  { id: 'c1', label: 'Lock cobalt + vermilion studio palette', at: 0.70 },
  { id: 'c2', label: 'Pin 3 poster references onto Moodboard', at: 0.74 },
  { id: 'c3', label: 'Wire project brief back to Canvas room', at: 0.78 },
];

export const ScrollFeatureStory: React.FC = () => {
  const trackRef = useRef<HTMLElement | null>(null);
  const [isDesktopSticky, setIsDesktopSticky] = useState<boolean>(true);
  const [prefersReduced, setPrefersReduced] = useState<boolean>(false);
  const [scrollP, setScrollP] = useState<number>(0.12);
  const [manualChapter, setManualChapter] = useState<number>(0);

  useEffect(() => {
    const mqDesktop = window.matchMedia('(min-width: 901px)');
    const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const syncModes = () => {
      setIsDesktopSticky(mqDesktop.matches);
      setPrefersReduced(mqReduced.matches);
    };
    syncModes();

    mqDesktop.addEventListener('change', syncModes);
    mqReduced.addEventListener('change', syncModes);
    return () => {
      mqDesktop.removeEventListener('change', syncModes);
      mqReduced.removeEventListener('change', syncModes);
    };
  }, []);

  const stickyActive = isDesktopSticky && !prefersReduced;

  useEffect(() => {
    if (!stickyActive) return;

    let rafId = 0;
    let lastP = -1;

    const measure = () => {
      rafId = 0;
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const navOffset = 70;
      const scrollable = Math.max(1, rect.height - (window.innerHeight - navOffset));
      const p = clamp01((navOffset - rect.top) / scrollable);
      if (Math.abs(p - lastP) > 0.0012) {
        lastP = p;
        setScrollP(p);
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(measure);
    };

    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [stickyActive]);

  const p = stickyActive ? scrollP : CHAPTERS[manualChapter].restProgress;
  const activeIdx = stickyActive ? activeChapterIndex(p) : manualChapter;
  const currentChapter = CHAPTERS[activeIdx];

  const jumpToChapter = (idx: number) => {
    if (!stickyActive) {
      setManualChapter(idx);
      return;
    }
    const el = trackRef.current;
    if (!el) return;
    const navOffset = 70;
    const trackTop = el.getBoundingClientRect().top + window.scrollY;
    const scrollable = Math.max(1, el.offsetHeight - (window.innerHeight - navOffset));
    const targetScrollY = trackTop - navOffset + CHAPTERS[idx].restProgress * scrollable;
    window.scrollTo({ top: targetScrollY, behavior: 'smooth' });
  };

  // --- Scene opacities & scrubbed animation factors ---
  // Scene A: Canvas + Freehand Sketch (0.00 -> 0.46)
  const sceneAOut = easeOutCubic(seg(p, 0.41, 0.47));
  const sceneAOpacity = 1 - sceneAOut;
  const card1In = easeOutCubic(seg(p, 0.0, 0.06));
  const card2In = easeOutCubic(seg(p, 0.02, 0.1));
  const card3In = easeOutCubic(seg(p, 0.05, 0.13));
  const wire1Draw = easeOutCubic(seg(p, 0.08, 0.16));
  const wire1Tag = easeOutCubic(seg(p, 0.14, 0.18));
  const wire2Draw = easeOutCubic(seg(p, 0.13, 0.21));
  const wire2Tag = easeOutCubic(seg(p, 0.18, 0.22));

  // Chapter 2 freehand drawing on Scene A (0.22 -> 0.42)
  const penModeActive = p >= 0.22 && p < 0.45;
  const highlightDraw = easeOutCubic(seg(p, 0.23, 0.30));
  const inkLoopDraw = easeOutCubic(seg(p, 0.29, 0.40));
  const stylusVisible = p > 0.225 && p < 0.42;
  const stylusPos =
    p < 0.295
      ? samplePolyline(HIGHLIGHT_TRAIL, seg(p, 0.23, 0.295))
      : samplePolyline(INK_LOOP_TRAIL, seg(p, 0.295, 0.40));

  // Scene B: Moodboard Wall (0.42 -> 0.68)
  const sceneBIn = easeOutCubic(seg(p, 0.42, 0.5));
  const sceneBOut = easeOutCubic(seg(p, 0.62, 0.68));
  const sceneBOpacity = Math.min(sceneBIn, 1 - sceneBOut);
  const moodScroll = seg(p, 0.46, 0.64);
  const moodFilterGeometry = p >= 0.53 && p < 0.67;

  // Scene C: Notes & Self-Checking Checklists (0.64 -> 0.86)
  const sceneCIn = easeOutCubic(seg(p, 0.64, 0.71));
  const sceneCOut = easeOutCubic(seg(p, 0.81, 0.87));
  const sceneCOpacity = Math.min(sceneCIn, 1 - sceneCOut);
  const doneCount = CHECKLIST_ITEMS.filter((item) => p >= item.at).length;
  const checklistRatio = doneCount / CHECKLIST_ITEMS.length;

  // Scene D: Commonplace Book + 3D Studio Sync (0.82 -> 1.00)
  const sceneDIn = easeOutCubic(seg(p, 0.82, 0.90));
  const sourceSlideIn = easeOutCubic(seg(p, 0.86, 0.93));
  const studioStripIn = easeOutCubic(seg(p, 0.89, 0.96));

  return (
    <section
      id="story"
      ref={trackRef}
      className={`story-track ${stickyActive ? 'is-sticky-mode' : 'is-static-mode'}`}
      aria-label="How beRuang works across views"
    >
      <div className="story-sticky">
        <div className="landing-container story-inner">
          {/* Scrubbed Chapter Rail */}
          <div className="story-rail-wrap">
            <div className="story-rail" role="tablist" aria-label="Workspace features">
              {CHAPTERS.map((ch, idx) => {
                const isActive = idx === activeIdx;
                const isPassed = idx < activeIdx;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`story-pill story-pill--${ch.accent} ${isActive ? 'is-active' : ''} ${
                      isPassed ? 'is-passed' : ''
                    }`}
                    onClick={() => jumpToChapter(idx)}
                  >
                    <span className="story-pill__num">{ch.num}</span>
                    <span>{ch.tabLabel}</span>
                  </button>
                );
              })}
            </div>
            <div className="story-progress-track" aria-hidden="true">
              <div
                className={`story-progress-fill story-progress-fill--${currentChapter.accent}`}
                style={{ transform: `scaleX(${Math.max(0.04, p)})` }}
              />
            </div>
          </div>

          {/* 2-Column Pinned Stage: Copy Left, Animated Choreographed App Right */}
          <div className="story-grid">
            {/* Left Editorial Chapter Copy */}
            <div className="story-copy">
              <div
                key={currentChapter.id}
                className="story-copy__inner"
              >
                <span className={`story-badge story-badge--${currentChapter.accent}`}>
                  {currentChapter.num} / 05 · {currentChapter.tabLabel}
                </span>
                <h2 className="story-copy__title">{currentChapter.title}</h2>
                <p className="story-copy__body">{currentChapter.body}</p>
              </div>

              <div className="story-copy__foot">
                <span className="story-hint">
                  <ArrowDown size={14} aria-hidden="true" />
                  <span>{currentChapter.nextHint}</span>
                </span>
                {!stickyActive && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => jumpToChapter((activeIdx + 1) % CHAPTERS.length)}
                  >
                    Next feature
                  </button>
                )}
              </div>
            </div>

            {/* Right Animated beRuang Studio Stage */}
            <div className="story-window" aria-hidden="true">
              {/* Mini App Window Header — active view tab glides with scroll */}
              <div className="story-win-bar">
                <div className="story-win-room">
                  <span className={`story-win-swatch story-win-swatch--${currentChapter.accent}`} />
                  <span>Design &amp; visuals</span>
                </div>
                <div className="story-win-tabs">
                  <span className={`story-win-tab ${activeIdx <= 1 ? 'is-active' : ''}`}>
                    <LayoutGrid size={12} />
                    <span>Canvas</span>
                  </span>
                  <span className={`story-win-tab ${activeIdx === 2 ? 'is-active' : ''}`}>
                    <ImageIcon size={12} />
                    <span>Board</span>
                  </span>
                  <span className={`story-win-tab ${activeIdx === 3 ? 'is-active' : ''}`}>
                    <FileText size={12} />
                    <span>Notes</span>
                  </span>
                  <span className={`story-win-tab ${activeIdx === 4 ? 'is-active' : ''}`}>
                    <BookOpen size={12} />
                    <span>Commonplace</span>
                  </span>
                </div>
              </div>

              {/* Dynamic Scrubbed Canvas Viewport */}
              <div className="story-stage">
                {/* === SCENE A: INFINITE CANVAS + LIVE FREEHAND PEN === */}
                <div
                  className="story-scene story-scene--canvas"
                  style={{
                    opacity: sceneAOpacity,
                    transform: `translate3d(0, ${(-sceneAOut * 28).toFixed(1)}px, 0) scale(${(
                      1 -
                      sceneAOut * 0.06
                    ).toFixed(4)})`,
                    pointerEvents: sceneAOpacity > 0.1 ? 'auto' : 'none',
                  }}
                >
                  {/* Floating Move / Pen / Marker Toolbar */}
                  <div className="story-canvas-tools">
                    <span className={`story-tool-chip ${!penModeActive ? 'is-active' : ''}`}>
                      <MousePointer2 size={12} />
                      <span>Move</span>
                    </span>
                    <span className={`story-tool-chip story-tool-chip--pen ${penModeActive ? 'is-active' : ''}`}>
                      <PenTool size={12} />
                      <span>Pen</span>
                    </span>
                    <span className={`story-tool-chip story-tool-chip--hl ${p > 0.23 && p < 0.31 ? 'is-active' : ''}`}>
                      <Highlighter size={12} />
                      <span>Marker</span>
                    </span>
                  </div>

                  {/* SVG Layer: Animated Wires (Ch 1) + Freehand Highlighter & Vermilion Loop (Ch 2) */}
                  <svg
                    className="story-canvas-svg"
                    viewBox="0 0 640 390"
                    preserveAspectRatio="xMidYMid meet"
                  >
                    {/* Wire 1: Sticky -> Palette */}
                    <path
                      d="M 248 112 C 292 112, 294 96, 338 96"
                      className="story-wire-path"
                      pathLength={100}
                      style={{
                        strokeDasharray: '100',
                        strokeDashoffset: `${(100 * (1 - wire1Draw)).toFixed(1)}`,
                        opacity: wire1Draw > 0.02 ? 1 : 0,
                      }}
                    />
                    {/* Wire 2: Palette -> Note */}
                    <path
                      d="M 456 176 C 456 226, 368 242, 314 268"
                      className="story-wire-path"
                      pathLength={100}
                      style={{
                        strokeDasharray: '100',
                        strokeDashoffset: `${(100 * (1 - wire2Draw)).toFixed(1)}`,
                        opacity: wire2Draw > 0.02 ? 1 : 0,
                      }}
                    />

                    {/* Chapter 2: Marigold Highlighter Sweep across Sticky card text */}
                    <path
                      d="M 52 138 Q 144 134 234 137"
                      className="story-highlighter-path"
                      pathLength={100}
                      style={{
                        strokeDasharray: '100',
                        strokeDashoffset: `${(100 * (1 - highlightDraw)).toFixed(1)}`,
                        opacity: highlightDraw > 0.01 ? 0.65 : 0,
                      }}
                    />

                    {/* Chapter 2: Vermilion Freehand Ink Loop around Palette + Arrow to Note */}
                    <path
                      d="M 456 36 C 546 28, 610 56, 606 112 C 602 168, 536 188, 444 184 C 356 180, 318 148, 326 96 C 334 48, 392 34, 452 38 M 404 184 C 392 224, 356 248, 312 268 M 328 252 L 310 269 L 334 274"
                      className="story-ink-path"
                      pathLength={100}
                      style={{
                        strokeDasharray: '100',
                        strokeDashoffset: `${(100 * (1 - inkLoopDraw)).toFixed(1)}`,
                        opacity: inkLoopDraw > 0.01 ? 1 : 0,
                      }}
                    />

                    {/* Live Stylus Nib Cursor tracing the exact tip of the stroke */}
                    {stylusVisible && (
                      <g
                        transform={`translate(${stylusPos[0].toFixed(1)}, ${stylusPos[1].toFixed(1)})`}
                        className="story-stylus-cursor"
                      >
                        <circle r="7" className="story-stylus-halo" />
                        <circle r="3.5" className="story-stylus-tip" />
                      </g>
                    )}
                  </svg>

                  {/* Card 1: Marigold Sticky */}
                  <div
                    className="story-card story-card--sticky"
                    style={{
                      opacity: 0.35 + card1In * 0.65,
                      transform: `translate3d(${(-18 * (1 - card1In)).toFixed(1)}px, ${(
                        20 *
                        (1 - card1In)
                      ).toFixed(1)}px, 0) scale(${(0.95 + card1In * 0.05).toFixed(4)})`,
                    }}
                  >
                    <div className="story-card__head">
                      <strong>Studio brief</strong>
                      <Link2 size={12} />
                    </div>
                    <p>Warm paper grounds paired with bright cobalt, vermilion &amp; marigold.</p>
                  </div>

                  {/* Wire Label 1 */}
                  <span
                    className="story-wire-pill story-wire-pill--1"
                    style={{
                      opacity: wire1Tag,
                      transform: `translate(-50%, -50%) scale(${(0.7 + wire1Tag * 0.3).toFixed(3)})`,
                    }}
                  >
                    color study
                  </span>

                  {/* Card 2: 5-Color Swatch Palette */}
                  <div
                    className="story-card story-card--palette"
                    style={{
                      opacity: card2In,
                      transform: `translate3d(${(32 * (1 - card2In)).toFixed(1)}px, ${(
                        14 *
                        (1 - card2In)
                      ).toFixed(1)}px, 0) scale(${(0.94 + card2In * 0.06).toFixed(4)})`,
                    }}
                  >
                    <div className="story-card__head">
                      <strong>Signature palette</strong>
                      <Link2 size={12} />
                    </div>
                    <div className="story-swatches">
                      <span className="story-swatch story-swatch--cobalt" />
                      <span className="story-swatch story-swatch--vermilion" />
                      <span className="story-swatch story-swatch--marigold" />
                      <span className="story-swatch story-swatch--mint" />
                      <span className="story-swatch story-swatch--orchid" />
                    </div>
                  </div>

                  {/* Wire Label 2 */}
                  <span
                    className="story-wire-pill story-wire-pill--2"
                    style={{
                      opacity: wire2Tag,
                      transform: `translate(-50%, -50%) scale(${(0.7 + wire2Tag * 0.3).toFixed(3)})`,
                    }}
                  >
                    feeds brief
                  </span>

                  {/* Card 3: Cobalt Linked Note */}
                  <div
                    className="story-card story-card--note"
                    style={{
                      opacity: card3In,
                      transform: `translate3d(0, ${(32 * (1 - card3In)).toFixed(1)}px, 0) scale(${(
                        0.94 +
                        card3In * 0.06
                      ).toFixed(4)})`,
                    }}
                  >
                    <div className="story-card__head">
                      <strong>Visual direction</strong>
                      <FileText size={12} />
                    </div>
                    <p>Tactile 1.5px ink frames, generous margins, and one clear focal card.</p>
                    <span className="story-mini-btn">Open full note</span>
                  </div>
                </div>

                {/* === SCENE B: PINTEREST MOODBOARD WALL === */}
                <div
                  className="story-scene story-scene--moodboard"
                  style={{
                    opacity: sceneBOpacity,
                    transform: `translate3d(0, ${((1 - sceneBIn) * 28 - sceneBOut * 24).toFixed(
                      1
                    )}px, 0) scale(${(0.94 + sceneBIn * 0.06 - sceneBOut * 0.04).toFixed(4)})`,
                    pointerEvents: sceneBOpacity > 0.1 ? 'auto' : 'none',
                  }}
                >
                  <div className="story-mood-filters">
                    <span className={`story-filter-chip ${!moodFilterGeometry ? 'is-active' : ''}`}>
                      All
                    </span>
                    <span className={`story-filter-chip ${moodFilterGeometry ? 'is-active' : ''}`}>
                      #geometry
                    </span>
                    <span className="story-filter-chip">#color</span>
                    <span className="story-filter-chip">#editorial</span>
                  </div>

                  <div className="story-masonry">
                    <div
                      className="story-masonry-col"
                      style={{ transform: `translate3d(0, ${(-moodScroll * 18).toFixed(1)}px, 0)` }}
                    >
                      <figure
                        className={`story-pin ${moodFilterGeometry ? 'is-highlighted' : ''}`}
                      >
                        <img
                          src="/posters/bauhaus-arch.svg"
                          alt="Bauhaus arch geometric poster"
                          loading="lazy"
                        />
                        <figcaption>
                          <span>Bauhaus Arch</span>
                          <span className="story-tag">#geometry</span>
                        </figcaption>
                      </figure>
                      <div className="story-pin story-pin--swatch">
                        <div className="story-swatches">
                          <span className="story-swatch story-swatch--cobalt" />
                          <span className="story-swatch story-swatch--vermilion" />
                          <span className="story-swatch story-swatch--marigold" />
                          <span className="story-swatch story-swatch--mint" />
                        </div>
                        <span className="story-pin__caption">Studio Palette</span>
                      </div>
                    </div>

                    <div
                      className="story-masonry-col"
                      style={{ transform: `translate3d(0, ${(12 - moodScroll * 28).toFixed(1)}px, 0)` }}
                    >
                      <figure className="story-pin">
                        <img
                          src="/posters/color-blocks.svg"
                          alt="Abstract bright color blocks poster"
                          loading="lazy"
                        />
                        <figcaption>
                          <span>Color Study</span>
                          <span className="story-tag">#color</span>
                        </figcaption>
                      </figure>
                      <figure
                        className={`story-pin ${moodFilterGeometry ? 'is-highlighted' : ''}`}
                      >
                        <img
                          src="/landing/studio-3d.jpg"
                          alt="3D sculptural moodboard frames"
                          loading="lazy"
                        />
                        <figcaption>
                          <span>3D Room Study</span>
                          <span className="story-tag">#geometry</span>
                        </figcaption>
                      </figure>
                    </div>

                    <div
                      className="story-masonry-col"
                      style={{ transform: `translate3d(0, ${(22 - moodScroll * 36).toFixed(1)}px, 0)` }}
                    >
                      <figure className="story-pin">
                        <img
                          src="/posters/silhouette-study.svg"
                          alt="Editorial silhouette study poster"
                          loading="lazy"
                        />
                        <figcaption>
                          <span>Silhouette</span>
                          <span className="story-tag">#editorial</span>
                        </figcaption>
                      </figure>
                      <div className="story-pin story-pin--link-chip">
                        <Link2 size={13} />
                        <span>Jump to Canvas</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* === SCENE C: CONNECTED NOTES & SELF-CHECKING CHECKLISTS === */}
                <div
                  className="story-scene story-scene--notes"
                  style={{
                    opacity: sceneCOpacity,
                    transform: `translate3d(0, ${((1 - sceneCIn) * 26 - sceneCOut * 22).toFixed(
                      1
                    )}px, 0) scale(${(0.95 + sceneCIn * 0.05 - sceneCOut * 0.04).toFixed(4)})`,
                    pointerEvents: sceneCOpacity > 0.1 ? 'auto' : 'none',
                  }}
                >
                  <div className="story-notes-split">
                    <article className="story-note-sheet">
                      <div className="story-note-sheet__top">
                        <span className="story-note-pill">
                          <Link2 size={12} />
                          <span>Pinned on Canvas</span>
                        </span>
                        <span className="story-tag">#direction</span>
                      </div>
                      <h3>Visual direction — bold &amp; tactile</h3>
                      <p>
                        Keep the workspace grounded on warm paper so uploaded moodboard photos and
                        accent notes stay vivid without visual noise.
                      </p>
                      <div className="story-note-links">
                        <span className="story-linked-chip">Studio brief</span>
                        <span className="story-linked-chip">Signature palette</span>
                      </div>
                    </article>

                    <div className="story-checklist-card">
                      <div className="story-checklist-card__head">
                        <span className="story-checklist-title">
                          <CheckSquare size={15} />
                          <strong>Launch checklist</strong>
                        </span>
                        <span className="story-checklist-count">
                          {doneCount} / {CHECKLIST_ITEMS.length}
                        </span>
                      </div>

                      <div className="story-checklist-bar">
                        <div
                          className="story-checklist-bar__fill"
                          style={{ transform: `scaleX(${Math.max(0.06, checklistRatio)})` }}
                        />
                      </div>

                      <ul className="story-checklist-list">
                        {CHECKLIST_ITEMS.map((item) => {
                          const isChecked = p >= item.at;
                          return (
                            <li
                              key={item.id}
                              className={`story-check-row ${isChecked ? 'is-done' : ''}`}
                            >
                              <span className="story-checkbox">
                                <Check size={12} strokeWidth={3} />
                              </span>
                              <span>{item.label}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>
                </div>

                {/* === SCENE D: COMMONPLACE BOOK (QUOTE + SOURCE) + 3D LIVE SYNC === */}
                <div
                  className="story-scene story-scene--commonplace"
                  style={{
                    opacity: sceneDIn,
                    transform: `translate3d(0, ${((1 - sceneDIn) * 26).toFixed(1)}px, 0) scale(${(
                      0.95 +
                      sceneDIn * 0.05
                    ).toFixed(4)})`,
                    pointerEvents: sceneDIn > 0.1 ? 'auto' : 'none',
                  }}
                >
                  <div className="story-commonplace-spread">
                    <blockquote
                      className="story-quote-panel"
                      style={{
                        transform: `translate3d(${(-18 * (1 - sceneDIn)).toFixed(1)}px, 0, 0)`,
                      }}
                    >
                      <span className="story-quote-kind">Quote</span>
                      <p>
                        &ldquo;Good design is as little design as possible. Less, but better —
                        because it concentrates on the essential aspects.&rdquo;
                      </p>
                      <div className="story-quote-reflection">
                        My note: keep every tool one tap away without cluttering the room.
                      </div>
                    </blockquote>

                    <aside
                      className="story-source-panel"
                      style={{
                        opacity: sourceSlideIn,
                        transform: `translate3d(${(26 * (1 - sourceSlideIn)).toFixed(1)}px, 0, 0)`,
                      }}
                    >
                      <span className="story-source-label">Source</span>
                      <strong>Ten Principles for Good Design</strong>
                      <span className="story-source-author">Dieter Rams</span>
                      <span className="story-source-meta">Vitsoe Archive · Design Philosophy</span>
                      <div className="story-source-tags">
                        <span className="story-tag">#clarity</span>
                        <span className="story-tag">#craft</span>
                      </div>
                    </aside>
                  </div>

                  <div
                    className="story-sync-strip"
                    style={{
                      opacity: studioStripIn,
                      transform: `translate3d(0, ${(16 * (1 - studioStripIn)).toFixed(1)}px, 0)`,
                    }}
                  >
                    <img
                      src="/landing/studio-3d.jpg"
                      alt="3D studio workspace synced across devices"
                      className="story-sync-thumb"
                    />
                    <div className="story-sync-copy">
                      <strong>
                        <Sparkles size={14} />
                        <span>Synced live across phone &amp; laptop</span>
                      </strong>
                      <span>
                        Save a quote or photo on mobile and see it land in your room instantly.
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
