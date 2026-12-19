import React from 'react';
import type { ViewMode } from '../types/workspace';

// The folded corner and arch echo the beRuang mark.
const marks: Record<ViewMode, React.ReactNode> = {
  canvas: (
    <>
      <path d="M2.5 11V7a4 4 0 0 1 8 0v4z" />
      <rect x="14" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="2.5" y="14.5" width="8" height="6.5" rx="2" />
      <circle cx="17.75" cy="17.5" r="3.75" />
    </>
  ),
  moodboard: (
    <>
      <rect x="2.5" y="3.5" width="19" height="17" rx="4" />
      <circle cx="8" cy="9" r="1.5" />
      <path d="m3 17 4-3 3 2 5-6 6.5 6" />
    </>
  ),
  design: (
    <>
      <path d="M7 2.5v19M17 2.5v19M2.5 7h19M2.5 17h19" />
    </>
  ),
  thoughts: (
    <>
      <path d="M4 5a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 5v10l-6.5 6.5h-7A2.5 2.5 0 0 1 4 19z" />
      <path d="M20 15h-4.5a2 2 0 0 0-2 2v4.5M8 8h8m-8 4h5" />
    </>
  ),
  notes: (
    <>
      <path d="M4 5a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 5v10l-6.5 6.5h-7A2.5 2.5 0 0 1 4 19z" />
      <path d="M20 15h-4.5a2 2 0 0 0-2 2v4.5M8 8h8m-8 4h4" />
    </>
  ),
  todos: (
    <path d="M20.5 11v6.5a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3H15M8 11l4 4L21 4.5" />
  ),
  commonplace: (
    <path d="M10.5 5H5a2.5 2.5 0 0 0-2.5 2.5V13h4a7 7 0 0 1-3 6c4 0 7-3.5 7-8zM21.5 5H16a2.5 2.5 0 0 0-2.5 2.5V13h4a7 7 0 0 1-3 6c4 0 7-3.5 7-8z" />
  ),
  connections: (
    <>
      <path d="m6.5 15.5 4-7m3 0 4 7M8 18h8" />
      <circle cx="12" cy="6" r="3" />
      <circle cx="5" cy="18" r="3" />
      <circle cx="19" cy="18" r="3" />
    </>
  ),
};

export function ViewIcon({ view }: { view: ViewMode }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {marks[view]}
    </svg>
  );
}
