import React, { useEffect, useRef, useState } from 'react';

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
  onProgress,
  onDone,
}) => {
  const skipAnim = !animate || prefersReducedMotion();
  const [shownLen, setShownLen] = useState(skipAnim ? text.length : 0);
  const doneRef = useRef(skipAnim);
  const onProgressRef = useRef(onProgress);
  const onDoneRef = useRef(onDone);
  onProgressRef.current = onProgress;
  onDoneRef.current = onDone;

  useEffect(() => {
    if (skipAnim) {
      setShownLen(text.length);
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
    const stepMs = text.length > 500 ? 14 : 22;

    const timer = window.setInterval(() => {
      // Advance by 2..5 characters, preferring word boundaries for smooth reading
      let next = Math.min(text.length, cursor + 3);
      while (next < text.length && next - cursor < 6 && text[next] !== ' ' && text[next] !== '\n') {
        next++;
      }
      if (next < text.length && text[next] === ' ') next++;

      cursor = next;
      setShownLen(cursor);
      onProgressRef.current?.();

      if (cursor >= text.length) {
        window.clearInterval(timer);
        if (!doneRef.current) {
          doneRef.current = true;
          onDoneRef.current?.();
        }
      }
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [text, skipAnim]);

  const isTyping = shownLen < text.length;

  return (
    <p
      className={`bear-stream-text ${isTyping ? 'is-streaming' : ''}`}
      onClick={() => {
        if (isTyping) {
          setShownLen(text.length);
          if (!doneRef.current) {
            doneRef.current = true;
            onDoneRef.current?.();
          }
        }
      }}
      title={isTyping ? 'Tap to show full reply' : undefined}
    >
      {text.slice(0, shownLen)}
      {isTyping && <span className="bear-stream-cursor" aria-hidden="true" />}
    </p>
  );
};
