/* Small choices about how the editor behaves, kept on this device. */

export interface Prefs {
  /** Moves the view along when what was moved or copied ends up off the screen. */
  follow: boolean;
  /** Zooms in on what Find shows, instead of only bringing it into view. */
  findZoom: boolean;
  /** Font families picked last, newest first. */
  fonts: string[];
  iconSize: number;
  /** Empty picks what can be seen best where the icon lands. */
  iconColor: string;
  iconStroke: number;
}
export const DEFAULT_PREFS: Prefs = { follow: true, findZoom: false, fonts: [], iconSize: 24, iconColor: '', iconStroke: 2 };
const KEY = 'beruang:design-prefs';
let kept: Prefs | null = null;

export function prefs(): Prefs {
  if (kept) return kept;
  try { kept = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs> }; } catch { kept = { ...DEFAULT_PREFS }; }
  return kept;
}
export function setPrefs(change: Partial<Prefs>): void {
  kept = { ...prefs(), ...change };
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* Then it only holds until the page closes. */ }
}
