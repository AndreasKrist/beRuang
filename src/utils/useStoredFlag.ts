import { useState } from 'react';

/** An on/off choice this browser remembers between visits. */
export function useStoredFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem(key) === 'yes'; }
    catch { return false; }
  });
  return [on, (next) => {
    setOn(next);
    try { localStorage.setItem(key, next ? 'yes' : 'no'); }
    catch { /* Private browsing can disable storage. */ }
  }];
}
