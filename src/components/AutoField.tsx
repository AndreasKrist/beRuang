import React, { useLayoutEffect, useRef } from 'react';

/** A text field that grows with its content, so nothing is cut off. */
export function AutoField({ value, onChange, onSelect, addedTo, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { /** Text can appear at the end while someone types: the cursor stays where it is. */ addedTo?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** What was typed last and where. The browser puts the cursor at the end when the text changes by itself. */
  const typed = useRef({ text: '', from: 0, to: 0 });
  const look = (field: HTMLTextAreaElement) => { typed.current = { text: field.value, from: field.selectionStart, to: field.selectionEnd }; };
  useLayoutEffect(() => {
    const field = ref.current!;
    const { text, from, to } = typed.current;
    if (addedTo && text && document.activeElement === field && field.value !== text && field.value.startsWith(text)) field.setSelectionRange(from, to);
  }, [value, addedTo]);
  useLayoutEffect(() => {
    const field = ref.current!;
    if (typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content')) return;
    const resize = () => {
      field.style.height = 'auto';
      field.style.height = field.scrollHeight + 'px';
    };
    resize();
    let width = field.clientWidth;
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) {
        width = field.clientWidth;
        resize();
      }
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [value]);
  return <textarea {...props} value={value} rows={1} ref={ref} onSelect={(e) => { look(e.currentTarget); onSelect?.(e); }} onChange={(e) => { look(e.currentTarget); onChange?.(e); }} />;
}
