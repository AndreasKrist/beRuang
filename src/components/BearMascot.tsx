import React from 'react';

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
 * Animation is subtle and automatically turned off under prefers-reduced-motion.
 */
export const BearAvatar: React.FC<{ mood?: BearMood; size?: number; className?: string }> = ({
  mood = 'curious',
  size = 44,
  className = '',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`bear-avatar bear-avatar--${mood} ${className}`.trim()}
    >
      {/* Ears */}
      <circle cx="17" cy="17" r="9" className="bear-fur" stroke="currentColor" strokeWidth="2.6" />
      <circle cx="17" cy="17" r="4.2" className="bear-ear-inner" />
      <circle cx="47" cy="17" r="9" className="bear-fur" stroke="currentColor" strokeWidth="2.6" />
      <circle cx="47" cy="17" r="4.2" className="bear-ear-inner" />
      {/* Head */}
      <rect
        x="11"
        y="16"
        width="42"
        height="38"
        rx="19"
        className="bear-fur"
        stroke="currentColor"
        strokeWidth="2.6"
      />
      {/* Snout */}
      <ellipse cx="32" cy="40" rx="11" ry="8.5" className="bear-snout" />
      {/* Nose */}
      <ellipse cx="32" cy="36.5" rx="4.2" ry="3" fill="currentColor" />
      {/* Eyes */}
      {mood === 'happy' ? (
        <>
          <path d="M21 31 Q23.5 27.5 26 31" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M38 31 Q40.5 27.5 43 31" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx="23.5" cy="30.5" r="2.7" fill="currentColor" className="bear-eye" />
          <circle cx="40.5" cy="30.5" r="2.7" fill="currentColor" className="bear-eye" />
        </>
      )}
      {/* Mouth */}
      {mood === 'curious' ? (
        <path d="M29 43 Q32 45 35 42.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      ) : mood === 'happy' ? (
        <path d="M27.5 41.5 Q32 46.5 36.5 41.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      ) : (
        <path d="M28.5 42.5 Q32 44.5 35.5 42.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      )}
      {/* Little curious spark when digging or curious */}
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
