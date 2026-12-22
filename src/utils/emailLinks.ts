export interface EmailLink { kind: 'verify' | 'reset'; token: string }

/** Reads a link from one of our emails: `#verify-email=…` or `#reset-password=…`. */
export function parseEmailLink(hash: string): EmailLink | null {
  const m = /^#(verify-email|reset-password)=([0-9a-f]{64})$/.exec(hash);
  return m ? { kind: m[1] === 'verify-email' ? 'verify' : 'reset', token: m[2] } : null;
}

/** Takes the link out of the address bar, so it isn't left in the history or a screenshot. */
export function takeEmailLink(): EmailLink | null {
  if (typeof window === 'undefined') return null;
  const link = parseEmailLink(window.location.hash);
  if (link) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return link;
}
