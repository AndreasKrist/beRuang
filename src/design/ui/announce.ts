import { createStore } from 'zustand/vanilla';

/* Short messages for screen readers. One line on the page reads them all, so two messages never talk over each other. */

export const spoken = createStore<{ text: string; count: number }>(() => ({ text: '', count: 0 }));
export const announce = (text: string): void => spoken.setState((s) => ({ text, count: s.count + 1 }));
