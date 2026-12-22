import { t } from '../i18n/translations';
import React, { useEffect, useRef, useState } from 'react';

import { plainBearText, type BearNoteRef } from '../utils/bearText';
import { BearRichText } from './BearBatch';

/** Classic warm 3-dot bouncing indicator while the Bear is thinking. */
export const BearTypingDots: React.FC<{ label?: string }> = ({ label = 'Bear is typing' }) => (
  <span className="bear-typing-dots" role="status" aria-label={label}>
    <span className="bear-typing-dots__dot" />
    <span className="bear-typing-dots__dot" />
    <span className="bear-typing-dots__dot" />
  </span>
);

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface BearStreamTextProps {
  text: string;
  /** When false, renders immediately without re-animating old messages. */
  animate?: boolean;
  notes?: BearNoteRef[];
  onOpenNote?: (id: string, spaceId: string) => void;
  onProgress?: () => void;
  onDone?: () => void;
}

/**
 * Smooth token-like streaming reveal (like Claude / Antigravity) with a soft blinking cursor.
 * Respects prefers-reduced-motion and lets the user click to reveal immediately.
 */
export const BearStreamText: React.FC<BearStreamTextProps> = ({
  text,
  animate = true,
  notes,
  onOpenNote,
  onProgress,
  onDone,
}) => {
  const display = plainBearText(text);
  const skipAnim = !animate || prefersReducedMotion();
  const [shownLen, setShownLen] = useState(skipAnim ? display.length : 0);
  const doneRef = useRef(skipAnim);
  const onProgressRef = useRef(onProgress);
  const onDoneRef = useRef(onDone);
  onProgressRef.current = onProgress;
  onDoneRef.current = onDone;

  useEffect(() => {
    if (skipAnim) {
      setShownLen(display.length);
      if (!doneRef.current) {
        doneRef.current = true;
        onDoneRef.current?.();
      }
      return;
    }

    setShownLen(0);
    doneRef.current = false;

    // Split into small natural chunks (2-5 chars / word pieces) so streaming feels crisp & alive
    let cursor = 0;
    const stepMs = display.length > 500 ? 14 : 22;

    const timer = window.setInterval(() => {
      // Advance by 2..5 characters, preferring word boundaries for smooth reading
      let next = Math.min(display.length, cursor + 3);
      while (next < display.length && next - cursor < 6 && display[next] !== ' ' && display[next] !== '\n') {
        next++;
      }
      if (next < display.length && display[next] === ' ') next++;

      cursor = next;
      setShownLen(cursor);
      onProgressRef.current?.();

      if (cursor >= display.length) {
        window.clearInterval(timer);
        if (!doneRef.current) {
          doneRef.current = true;
          onDoneRef.current?.();
        }
      }
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [display, skipAnim]);

  const isTyping = shownLen < display.length;

  return (
    <p
      className={`bear-stream-text ${isTyping ? 'is-streaming' : ''}`}
      onClick={() => {
        if (isTyping) {
          setShownLen(display.length);
          if (!doneRef.current) {
            doneRef.current = true;
            onDoneRef.current?.();
          }
        }
      }}
      title={isTyping ? t('bear.showAll') : undefined}
    >
      {isTyping ? (
        <>
          {display.slice(0, shownLen)}
          <span className="bear-stream-cursor" aria-hidden="true" />
        </>
      ) : (
        <BearRichText text={text} notes={notes} onOpenNote={onOpenNote} />
      )}
    </p>
  );
};
