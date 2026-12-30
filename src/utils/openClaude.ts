import { useState } from 'react';

/* Where the button on a task opens Claude. Chosen on each device, because not every device has the desktop app. */

export type ClaudePlace = 'browser' | 'desktop';
const KEY = 'beruang:open-claude-in';

export function savedClaudePlace(): ClaudePlace {
  try { return localStorage.getItem(KEY) === 'desktop' ? 'desktop' : 'browser'; }
  catch { return 'browser'; }
}

export function useClaudePlace(): [ClaudePlace, (place: ClaudePlace) => void] {
  const [place, setPlace] = useState(savedClaudePlace);
  return [place, (next) => {
    setPlace(next);
    try { localStorage.setItem(KEY, next); }
    catch { /* Private browsing can disable storage. */ }
  }];
}

/** Longer addresses are cut off or refused on the way. A prompt like that has to be pasted. */
const MOST_IN_ADDRESS = 8000;
export const fitsInAddress = (prompt: string): boolean => encodeURIComponent(prompt).length <= MOST_IN_ADDRESS;

export const claudeUrl = (place: ClaudePlace, prompt: string): string =>
  `${place === 'desktop' ? 'claude://claude.ai/new' : 'https://claude.ai/new'}${fitsInAddress(prompt) ? `?q=${encodeURIComponent(prompt)}` : ''}`;

/** Where Claude lists its connectors, to connect one again. */
export const CONNECTORS_URL = 'https://claude.ai/customize/connectors';

/** Claude's own page for adding a connector, with the name and the address filled in. The person still confirms there. */
export const addToClaudeUrl = (connectorUrl: string): string =>
  `${CONNECTORS_URL}?${new URLSearchParams({ modal: 'add-custom-connector', connectorName: 'beRuang', connectorUrl })}`;

/** False when the browser didn't let a new tab open. */
export function openClaude(place: ClaudePlace, prompt: string): boolean {
  if (place === 'desktop') {
    window.location.assign(claudeUrl(place, prompt));
    return true;
  }
  const tab = window.open(claudeUrl(place, prompt), '_blank');
  if (tab) tab.opener = null;
  return Boolean(tab);
}
