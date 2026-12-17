import React, { useLayoutEffect, useRef } from 'react';

/** A text field that grows with its content, so nothing is cut off. */
export function AutoField({ value, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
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
  return <textarea {...props} value={value} rows={1} ref={ref} />;
}
