import { useEffect, useRef } from 'react';

/** Always on the page, also while empty: a screen reader only follows a place it already knows. */
export function Notice({ text, onDone }: { text: string | null; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!text) return;
    const timer = window.setTimeout(() => done.current(), Math.max(3500, text.length * 70));
    return () => window.clearTimeout(timer);
  }, [text]);
  return <div role="status" aria-live="polite">{text && <div className="studio-toast de-notice"><span>{text}</span></div>}</div>;
}
