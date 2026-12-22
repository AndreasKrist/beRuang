import { useT } from '../i18n/translations';
import { usePaperTheme } from '../utils/theme';
import React, { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, RotateCcw } from 'lucide-react';
import { BrandMark } from './BrandMark';

export type StatusPageKind = '404' | '403' | 'error';

interface StudioStatusPageProps {
  kind: StatusPageKind;
  pathname?: string;
  errorDetail?: string;
  authenticated?: boolean;
  onPrimaryAction: () => void;
  onSecondaryAction?: () => void;
}

type ScrapKey = 'card' | 'note' | 'palette' | 'bear';
type Offset = { x: number; y: number };

const SWATCHES = ['#ff5b35', '#ff91c9', '#ffce33', '#39c996', '#234eff'];

function clampOffset(x: number, y: number): Offset {
  return {
    x: Math.max(-240, Math.min(240, x)),
    y: Math.max(-180, Math.min(180, y)),
  };
}

export const StudioStatusPage: React.FC<StudioStatusPageProps> = ({
  kind,
  pathname,
  errorDetail,
  authenticated = false,
  onPrimaryAction,
  onSecondaryAction,
}) => {
  usePaperTheme();
  const tr = useT();
  const [offsets, setOffsets] = useState<Record<ScrapKey, Offset>>({
    card: { x: 0, y: 0 },
    note: { x: 0, y: 0 },
    palette: { x: 0, y: 0 },
    bear: { x: 0, y: 0 },
  });
  const [dragging, setDragging] = useState<ScrapKey | null>(null);
  const dragRef = useRef<{
    key: ScrapKey;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const startDrag = (key: ScrapKey) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const current = offsets[key];
    dragRef.current = {
      key,
      startX: e.clientX,
      startY: e.clientY,
      originX: current.x,
      originY: current.y,
    };
    setDragging(key);
  };

  const moveDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active) return;
    const next = clampOffset(
      active.originX + (e.clientX - active.startX),
      active.originY + (e.clientY - active.startY)
    );
    setOffsets((prev) => ({ ...prev, [active.key]: next }));
  };

  const endDrag = () => {
    dragRef.current = null;
    setDragging(null);
  };

  const isError = kind === 'error';
  const isForbidden = kind === '403';

  const badgeText = isError
    ? tr('status.badgeError')
    : isForbidden
      ? tr('status.badge403')
      : tr('status.badge404');

  const headingLead = isError
    ? tr('status.leadError')
    : isForbidden
      ? tr('status.lead403')
      : tr('status.lead404');

  const headingAccent = isError
    ? tr('status.accentError')
    : isForbidden
      ? tr('status.accent403')
      : tr('status.accent404');

  const subtitle = isError
    ? tr('status.textError')
    : isForbidden
      ? tr('status.text403')
      : tr('status.text404');

  const primaryLabel = isError
    ? tr('status.reload')
    : authenticated
      ? tr('status.toStudio')
      : tr('auth.back');

  const secondaryLabel = isError ? tr('status.home') : tr('status.goBack');

  const stickyNoteLines = isError
    ? [tr('status.note1'), tr('status.note2')]
    : isForbidden
      ? [tr('status.note3'), tr('status.note4')]
      : [tr('status.note5'), tr('status.note6')];

  const polaroidCode = isError ? 'ERR' : isForbidden ? '403' : '404';
  const polaroidCaption = isError
    ? tr('status.capError')
    : isForbidden
      ? tr('status.cap403')
      : tr('status.cap404');

  return (
    <div className="landing-page status-page" data-status-kind={kind}>
      {/* Top nav matching landing page */}
      <header className="status-nav">
        <a
          href="/"
          aria-label={tr('status.homeAria')}
          onClick={(e) => {
            e.preventDefault();
            onPrimaryAction();
          }}
        >
          <BrandMark />
        </a>
        <button
          type="button"
          className="landing-button landing-button--dark"
          onClick={onPrimaryAction}
        >
          {authenticated ? tr('status.open') : tr('status.home')}
          <ArrowRight size={16} />
        </button>
      </header>

      {/* Main dotted studio canvas */}
      <main className="status-stage">
        <div className="status-scene">
          {/* Playful draggable scraps matching the landing hero */}
          <div className="status-scraps" aria-hidden="true">
            {/* Top-left: Taped 404/ERR polaroid card + smiling flower */}
            <div
              className={`status-scrap status-scrap--card ${dragging === 'card' ? 'is-dragging' : ''}`}
              style={{
                translate: `${offsets.card.x}px ${offsets.card.y}px`,
              }}
              onPointerDown={startDrag('card')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div className="status-scrap__paper status-polaroid">
                <span className="status-tape" />
                <div className={`status-polaroid__frame ${isError ? 'is-error' : ''}`}>
                  <span className="status-polaroid__code">{polaroidCode}</span>
                </div>
                <span className="status-polaroid__caption">{polaroidCaption}</span>
                <svg className="status-flower" viewBox="-55 -55 110 110">
                  {['white', '#ff91c9'].map((fill, i) => (
                    <g key={fill} fill={fill} stroke={fill} strokeWidth={i ? 0 : 9}>
                      {Array.from({ length: 9 }, (_, n) => (
                        <ellipse
                          key={n}
                          cy="-28"
                          rx="13"
                          ry="21"
                          transform={`rotate(${40 * n})`}
                        />
                      ))}
                    </g>
                  ))}
                  <g
                    transform="rotate(17)"
                    fill="none"
                    stroke="#16161a"
                    strokeWidth="4"
                    strokeLinecap="round"
                  >
                    <circle r="24" fill="#ffce33" />
                    <path d="M-7 -9v6 M7 -9v6 M-11 5Q0 19 11 5" />
                  </g>
                </svg>
              </div>
              <span className="status-drag-hint">
                {tr('status.drag')}
                <svg viewBox="0 0 80 54" fill="none" stroke="#16161a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M74 44C46 46 24 33 13 10" />
                  <path d="M6 20L12 8L24 14" />
                </svg>
              </span>
            </div>

            {/* Top-right: Glossy red-thumbtacked sticky note */}
            <div
              className={`status-scrap status-scrap--note ${dragging === 'note' ? 'is-dragging' : ''}`}
              style={{
                translate: `${offsets.note.x}px ${offsets.note.y}px`,
              }}
              onPointerDown={startDrag('note')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div className="status-scrap__paper status-sticky">
                <span className="status-thumbtack" />
                <span>
                  {stickyNoteLines[0]}
                  <br />
                  {stickyNoteLines[1]}
                </span>
                <svg
                  className="status-sticky__doodle"
                  viewBox="0 0 70 49"
                  fill="none"
                  stroke="#fa462a"
                  strokeWidth="5"
                  strokeLinecap="round"
                >
                  <path d="M35 44C-24 10 17-11 34 16C61-16 83 9 36 43L31 47" />
                </svg>
              </div>
            </div>

            {/* Bottom-left: Studio 5-color palette card */}
            <div
              className={`status-scrap status-scrap--palette ${dragging === 'palette' ? 'is-dragging' : ''}`}
              style={{
                translate: `${offsets.palette.x}px ${offsets.palette.y}px`,
              }}
              onPointerDown={startDrag('palette')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div className="status-scrap__paper status-palette">
                {SWATCHES.map((color) => (
                  <span key={color} style={{ backgroundColor: color }} />
                ))}
              </div>
            </div>

            {/* Bottom-right: Artist bear + cobalt pencil trail */}
            <div
              className={`status-scrap status-scrap--bear ${dragging === 'bear' ? 'is-dragging' : ''}`}
              style={{
                translate: `${offsets.bear.x}px ${offsets.bear.y}px`,
              }}
              onPointerDown={startDrag('bear')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div className="status-scrap__paper status-bear">
                <img
                  src="/landing/artist.webp"
                  width={420}
                  height={420}
                  alt=""
                  draggable={false}
                />
                <svg className="status-bear-line" viewBox="0 0 180 78" fill="none">
                  <path
                    d="M4 62C42 74 72 44 60 28C48 12 28 36 52 54C84 78 134 52 174 16"
                    stroke="#234eff"
                    strokeWidth="5"
                    strokeLinecap="round"
                    pathLength={1}
                  />
                </svg>
              </div>
            </div>
          </div>

          {/* Center copy & CTAs */}
          <div className="status-copy">
            <span className={`status-eyebrow ${isError ? 'is-error' : ''}`}>{badgeText}</span>

            <h1>
              <svg className="status-sparkle" viewBox="0 0 56 56" aria-hidden="true">
                <path
                  d="M28 4C30 20 36 26 52 28C36 30 30 36 28 52C26 36 20 30 4 28C20 26 26 20 28 4Z"
                  fill="#ffce33"
                  stroke="#16161a"
                  strokeWidth="3.2"
                  strokeLinejoin="round"
                />
              </svg>
              {headingLead}
              <br />
              <span className={`status-accent ${isError ? 'is-error' : ''}`}>
                {headingAccent}
                <svg viewBox="0 0 218 22" fill="none" aria-hidden="true">
                  <path
                    d="M4 13C66 5 144 4 214 10"
                    stroke="currentColor"
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    pathLength={1}
                  />
                  <path
                    d="M26 19C82 13 138 13 188 17"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    pathLength={1}
                  />
                </svg>
              </span>
              <svg className="status-rays" viewBox="0 0 42 42" fill="none" aria-hidden="true">
                <path
                  d="M8 14L20 4 M16 24L34 15 M21 35L38 33"
                  stroke="currentColor"
                  strokeWidth="3.6"
                  strokeLinecap="round"
                />
              </svg>
            </h1>

            <p className="status-subtitle">{subtitle}</p>

            {kind === '404' && pathname && (
              <div className="status-path-chip" aria-label={tr('status.path')}>
                <span>{tr('status.path')}</span>
                <code>{pathname}</code>
              </div>
            )}

            {isError && errorDetail && (
              <div className="status-error-box" role="alert">
                <code>{errorDetail}</code>
              </div>
            )}

            <div className="status-actions">
              <button
                type="button"
                className="landing-button"
                onClick={onPrimaryAction}
              >
                {isError ? <RotateCcw size={18} /> : null}
                <span>{primaryLabel}</span>
                {!isError ? <ArrowRight size={18} /> : null}
              </button>

              {onSecondaryAction && (
                <button
                  type="button"
                  className="landing-button landing-button--light"
                  onClick={onSecondaryAction}
                >
                  <ArrowLeft size={17} />
                  <span>{secondaryLabel}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Minimal matching footer */}
      <footer className="status-footer">
        <span>beRuang studio</span>
        <div className="status-footer__links">
          <a href="/privacy">{tr('auth.privacy')}</a>
          <a href="/terms">{tr('auth.terms')}</a>
        </div>
      </footer>
    </div>
  );
};
