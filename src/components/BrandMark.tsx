import React from 'react';

interface BrandMarkProps {
  compact?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ compact = false }) => {
  return (
    <div className="brand-mark" aria-label="beRuang">
      <svg
        className="brand-mark__icon"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
      >
        <rect width="64" height="64" rx="18" fill="var(--color-marigold)" />
        <rect
          x="1.5"
          y="1.5"
          width="61"
          height="61"
          rx="16.5"
          stroke="var(--color-ink)"
          strokeWidth="3"
        />
        <circle cx="19" cy="21" r="7.5" fill="var(--color-ink)" />
        <circle cx="45" cy="21" r="7.5" fill="var(--color-ink)" />
        <circle cx="19" cy="21" r="3.1" fill="var(--color-paper)" />
        <circle cx="45" cy="21" r="3.1" fill="var(--color-paper)" />
        <rect x="13" y="19.5" width="38" height="30.5" rx="15.25" fill="var(--color-ink)" />
        <circle cx="25.5" cy="31.5" r="2.2" fill="var(--color-paper)" />
        <circle cx="38.5" cy="31.5" r="2.2" fill="var(--color-paper)" />
        <rect x="26" y="35.5" width="12" height="8.5" rx="4.25" fill="var(--color-paper)" />
        <ellipse cx="32" cy="38.4" rx="2.8" ry="1.8" fill="var(--color-ink)" />
      </svg>
      {!compact && (
        <span className="brand-mark__word">
          <span className="brand-mark__be">be</span>
          <span className="brand-mark__ruang">Ruang</span>
        </span>
      )}
    </div>
  );
};
