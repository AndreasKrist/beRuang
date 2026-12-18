import React from 'react';
import { BEAR_FURS, useBearStyle } from '../utils/bearStyle';

export type BearMood = 'curious' | 'happy' | 'calm' | 'digging';

interface BearMascotProps {
  mood?: BearMood;
  size?: number;
  line?: string;
  className?: string;
  children?: React.ReactNode;
}

/**
 * The beRuang bear mascot — short, warm, curious, never nagging.
 * Reflects the user's chosen fur color and accessory everywhere it appears.
 * Animation is subtle and automatically turned off under prefers-reduced-motion.
 */
export const BearAvatar: React.FC<{ mood?: BearMood; size?: number; className?: string }> = ({
  mood = 'curious',
  size = 44,
  className = '',
}) => {
  const [style] = useBearStyle();
  const palette = BEAR_FURS[style.fur] ?? BEAR_FURS.honey;
  // Drawn in ink in both themes, so the face never flips. Only the ink-colored
  // bear needs light eyes to be seen against its own fur.
  const onFur = style.fur === 'charcoal' ? palette.snout : 'currentColor';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={{ '--edge': `${Math.min(1.2, size / 50)}px` } as React.CSSProperties}
      className={`bear-avatar bear-avatar--${mood} ${className}`.trim()}
    >
      {/* Headphones band behind head */}
      {style.accessory === 'headphones' && (
        <g>
          {style.fur === 'charcoal' && (
            <path
              d="M11 32 C11 11, 53 11, 53 32"
              stroke="#D8E2FF"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
          )}
          <path
            d="M11 32 C11 11, 53 11, 53 32"
            stroke={style.fur === 'charcoal' ? '#5C82FF' : 'var(--color-cobalt)'}
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Ears */}
      <circle cx="17" cy="17" r="9" fill={palette.fur} stroke="currentColor" strokeWidth="2.6" />
      <circle cx="17" cy="17" r="4.2" fill={palette.inner} />
      <circle cx="47" cy="17" r="9" fill={palette.fur} stroke="currentColor" strokeWidth="2.6" />
      <circle cx="47" cy="17" r="4.2" fill={palette.inner} />

      {/* Sprout on top of head */}
      {style.accessory === 'sprout' && (
        <g>
          <path d="M32 16 Q32 9 35 6" stroke="var(--color-mint)" strokeWidth="2.4" strokeLinecap="round" />
          <ellipse cx="38.5" cy="7.5" rx="4.2" ry="2.4" transform="rotate(-20 38.5 7.5)" fill="var(--color-mint)" stroke="currentColor" strokeWidth="1.5" />
          <ellipse cx="27.5" cy="9.5" rx="3.8" ry="2.2" transform="rotate(24 27.5 9.5)" fill="var(--color-mint)" stroke="currentColor" strokeWidth="1.5" />
        </g>
      )}

      {/* Head */}
      <rect
        x="11"
        y="16"
        width="42"
        height="38"
        rx="19"
        fill={palette.fur}
        stroke="currentColor"
        strokeWidth="2.6"
      />

      {/* Artist Beret */}
      {style.accessory === 'beret' && (
        <g>
          <path
            d="M14 19 C16 8, 44 6, 51 17 C43 19, 24 20, 14 19 Z"
            fill="var(--color-vermilion)"
            stroke="currentColor"
            strokeWidth="2.2"
          />
          <path d="M32 9 L34 5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {/* Snout */}
      <ellipse cx="32" cy="40" rx="11" ry="8.5" fill={palette.snout} />
      {/* Nose */}
      <ellipse cx="32" cy="36.5" rx="4.2" ry="3" fill="currentColor" />

      {/* Eyes */}
      {mood === 'happy' ? (
        <>
          <path d="M21 31 Q23.5 27.5 26 31" stroke={onFur} strokeWidth="2.6" strokeLinecap="round" />
          <path d="M38 31 Q40.5 27.5 43 31" stroke={onFur} strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="23.5" cy="30.5" r="2.7" fill={onFur} className="bear-eye" />
          <circle cx="40.5" cy="30.5" r="2.7" fill={onFur} className="bear-eye" />
        </>
      )}

      {/* Round Glasses */}
      {style.accessory === 'glasses' && (
        <g stroke={onFur} strokeWidth="2">
          <circle cx="23.5" cy="30.5" r="6.2" fill="rgba(255,255,255,0.2)" />
          <circle cx="40.5" cy="30.5" r="6.2" fill="rgba(255,255,255,0.2)" />
          <path d="M29.7 30.5 H34.3" />
        </g>
      )}

      {/* Headphones ear cups */}
      {style.accessory === 'headphones' && (
        <g>
          <rect
            x="6"
            y="27"
            width="6.5"
            height="13"
            rx="3"
            fill={style.fur === 'charcoal' ? '#5C82FF' : 'var(--color-cobalt)'}
            stroke={style.fur === 'charcoal' ? '#D8E2FF' : 'currentColor'}
            strokeWidth="2"
          />
          <rect
            x="51.5"
            y="27"
            width="6.5"
            height="13"
            rx="3"
            fill={style.fur === 'charcoal' ? '#5C82FF' : 'var(--color-cobalt)'}
            stroke={style.fur === 'charcoal' ? '#D8E2FF' : 'currentColor'}
            strokeWidth="2"
          />
        </g>
      )}

      {/* Mouth */}
      {mood === 'curious' ? (
        <path d="M29 43 Q32 45 35 42.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      ) : mood === 'happy' ? (
        <path d="M27.5 41.5 Q32 46.5 36.5 41.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      ) : (
        <path d="M28.5 42.5 Q32 44.5 35.5 42.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      )}

      {/* Cozy Scarf */}
      {style.accessory === 'scarf' && (
        <g>
          <rect x="17" y="49" width="30" height="7" rx="3.5" fill="var(--color-marigold)" stroke="currentColor" strokeWidth="2" />
          <rect x="36" y="52" width="7" height="10" rx="2.5" fill="var(--color-vermilion)" stroke="currentColor" strokeWidth="2" />
        </g>
      )}

      {/* Little curious spark when digging */}
      {mood === 'digging' && (
        <path
          d="M52 10 L54 6 M56 14 L60 13"
          stroke="var(--color-vermilion)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
};

export const BearPrompt: React.FC<BearMascotProps> = ({
  mood = 'curious',
  size = 44,
  line,
  className = '',
  children,
}) => {
  return (
    <div className={`bear-prompt ${className}`.trim()}>
      <BearAvatar mood={mood} size={size} />
      <div className="bear-prompt__body">
        {line && <p className="bear-prompt__line">{line}</p>}
        {children}
      </div>
    </div>
  );
};
