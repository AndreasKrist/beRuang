import { useCallback, useState } from 'react';
import type { Actions } from '../actions';

/** Like `useState`, but still there after the panel was closed or another tab was open, for as long as the design is. */
export function useKept<T>(actions: Actions, key: string, first: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => (actions.kept.has(key) ? actions.kept.get(key) as T : first));
  const set = useCallback((next: T) => { actions.kept.set(key, next); setValue(next); }, [actions, key]);
  return [value, set];
}
