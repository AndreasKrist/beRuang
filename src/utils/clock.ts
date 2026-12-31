/*
 * One way to write a time everywhere: 24 hours in Indonesian, and what the browser is set to in English. It is kept as
 * `HH:MM`. A field of the browser itself would follow the computer instead, and say something else than the text next to it.
 */

const pad = (n: number) => String(n).padStart(2, '0');

export function twelveHours(lang: 'en' | 'id'): boolean {
  if (lang === 'id' || typeof navigator === 'undefined') return false;
  try { return Boolean(new Intl.DateTimeFormat(navigator.language, { hour: 'numeric' }).resolvedOptions().hour12); }
  catch { return false; }
}

/** `15:00` as people read it here: "15:00" or "3:00 PM". */
export function clockText(time: string, lang: 'en' | 'id', twelve = twelveHours(lang)): string {
  const [h, m] = time.split(':').map(Number);
  if (!twelve || !Number.isFinite(h) || !Number.isFinite(m)) return time;
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Hours as people say them: "3" on its own is in the afternoon, "7" in the morning, "12 malam" the end of the day. */
export function clock(hour: number, minute: number, part?: string): string | null {
  let h = hour;
  const p = part?.toLowerCase().replace(/\./g, '');
  if (minute > 59 || h > 24) return null;
  if (p && h > 12) return h < 24 ? `${pad(h)}:${pad(minute)}` : null;
  if (p === 'am' || p === 'pagi' || p === 'morning') h %= 12;
  else if (p === 'pm' || p === 'sore' || p === 'afternoon' || p === 'evening') h = (h % 12) + 12;
  else if (p === 'siang' || p === 'noon') h = h <= 4 ? h + 12 : h;
  else if (p === 'malam' || p === 'night') { if (h === 12) return '23:59'; if (h >= 5) h += 12; }
  else if (!p && h >= 1 && h <= 6) h += 12;
  if (h === 24) return '23:59';
  return `${pad(h)}:${pad(minute)}`;
}

/** What someone types into a field for a time: "15:30", "1530", "3 pm", "jam 3". Null when it isn't one. */
export function readClock(text: string): string | null {
  const m = /^(?:jam|pukul|at)?\s*(\d{1,2})(?:\s*[:.]?\s*(\d{2}))?\s*([ap]\.?\s?m\.?|pagi|siang|sore|malam)?$/i.exec(text.trim());
  if (!m) return null;
  const part = m[3]?.replace(/[.\s]/g, '');
  // "03:00" is written out, so it is meant that way.
  return clock(Number(m[1]), Number(m[2] ?? 0), part ?? (m[2] && m[1].length === 2 ? 'as is' : undefined));
}
