import React from 'react';
import type { AccentColor, SpaceMotif } from '../types/workspace';

interface SpaceMotifIconProps {
  motif: SpaceMotif;
  accent: AccentColor;
  size?: number;
}

const ACCENT_VAR: Record<AccentColor, string> = {
  cobalt: 'var(--color-cobalt)',
  vermilion: 'var(--color-vermilion)',
  marigold: 'var(--color-marigold)',
  mint: 'var(--color-mint)',
  orchid: 'var(--color-orchid)',
};

export const SpaceMotifIcon: React.FC<SpaceMotifIconProps> = ({
  motif,
  accent,
  size = 24,
}) => {
  const fill = ACCENT_VAR[accent];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="space-motif-icon"
    >
      {motif === 'arch' && (
        <>
          <path
            d="M5 23V13C5 8.03 9.03 4 14 4C18.97 4 23 8.03 23 13V23H5Z"
            fill={fill}
            stroke="var(--color-ink)"
            strokeWidth="2"
          />
          <circle cx="14" cy="14" r="3.5" fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="1.8" />
        </>
      )}
      {motif === 'circle' && (
        <>
          <circle cx="12" cy="14" r="8" fill={fill} stroke="var(--color-ink)" strokeWidth="2" />
          <circle cx="19" cy="10" r="4.5" fill="var(--color-marigold)" stroke="var(--color-ink)" strokeWidth="1.8" />
        </>
      )}
      {motif === 'blocks' && (
        <>
          <rect x="4" y="4" width="12" height="12" rx="3" fill={fill} stroke="var(--color-ink)" strokeWidth="2" />
          <rect x="13" y="13" width="11" height="11" rx="3" fill="var(--color-paper)" stroke="var(--color-ink)" strokeWidth="2" />
        </>
      )}
      {motif === 'wave' && (
        <>
          <rect x="4" y="5" width="20" height="18" rx="6" fill={fill} stroke="var(--color-ink)" strokeWidth="2" />
          <path
            d="M8 15C10 11.5 12 11.5 14 15C16 18.5 18 18.5 20 15"
            stroke="var(--color-ink)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
};
