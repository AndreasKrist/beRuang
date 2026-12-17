import React, { useRef } from 'react';

/** Opens and closes its content by growing, instead of popping in and out. */
export function Reveal({ open, role, children }: { open: boolean; role?: string; children: React.ReactNode }) {
  // Keep showing the last content while it closes.
  const last = useRef(children);
  if (open) last.current = children;
  return (
    <div className="reveal" role={role} data-open={open || undefined} inert={!open}>
      <div>{last.current}</div>
    </div>
  );
}
