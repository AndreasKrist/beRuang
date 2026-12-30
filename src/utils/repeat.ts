/*
 * Tasks that come back. Used by the app and by the server, so it knows nothing of either.
 * A repeat is kept as a short text: `daily`, `weekdays`, `weekly:1,4` (0 is Sunday) or `monthly:5`.
 * Days are `YYYY-MM-DD` in the person's own time zone, and times `HH:MM`.
 */

const pad = (n: number) => String(n).padStart(2, '0');
const at = (day: string) => new Date(`${day}T00:00:00Z`);
export const dayPlus = (day: string, days: number): string => new Date(at(day).getTime() + days * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (day: string): number => at(day).getUTCDay();
export const isDay = (day: unknown): day is string => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(at(day).getTime()) && dayPlus(day, 0) === day;
export const isTime = (time: unknown): time is string => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

/** The same repeat in its one way of writing, or null when it isn't one. */
export function cleanRepeat(repeat: unknown): string | null {
  if (typeof repeat !== 'string') return null;
  if (repeat === 'daily' || repeat === 'weekdays') return repeat;
  const [kind, rest = ''] = repeat.split(':');
  const numbers = [...new Set(rest.split(',').map((n) => (/^\d{1,2}$/.test(n.trim()) ? Number(n) : -1)))].sort((a, b) => a - b);
  if (kind === 'weekly' && numbers.every((n) => n >= 0 && n <= 6)) return numbers.length === 7 ? 'daily' : `weekly:${numbers.join(',')}`;
  if (kind === 'monthly' && numbers.length === 1 && numbers[0] >= 1 && numbers[0] <= 31) return `monthly:${numbers[0]}`;
  return null;
}

/** The weekdays of a weekly repeat. */
export const repeatDays = (repeat: string): number[] => (repeat.startsWith('weekly:') ? repeat.slice(7).split(',').map(Number) : []);

/** The first day on or after `from` that fits. */
export function repeatFrom(repeat: string, from: string): string {
  if (repeat.startsWith('monthly:')) {
    const wanted = Number(repeat.slice(8));
    let [y, m] = from.split('-').map(Number);
    for (;;) {
      // The 31st of a short month is its last day.
      const day = `${y}-${pad(m)}-${pad(Math.min(wanted, new Date(Date.UTC(y, m, 0)).getUTCDate()))}`;
      if (day >= from) return day;
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  const fits = (day: string) => {
    const w = weekdayOf(day);
    return repeat === 'daily' || (repeat === 'weekdays' ? w >= 1 && w <= 5 : repeatDays(repeat).includes(w));
  };
  let day = from;
  for (let i = 0; i < 7 && !fits(day); i++) day = dayPlus(day, 1);
  return day;
}

/** When the next one is due. Never in the past, however long the last one was late. */
export function nextDay(repeat: string, due: string | undefined, today: string): string {
  const last = due && due > today ? due : today;
  const next = repeatFrom(repeat, dayPlus(last, 1));
  // Done late but before the next one was due: that one still comes.
  if (due && due < today) {
    const missed = repeatFrom(repeat, dayPlus(due, 1));
    if (missed >= today) return missed;
  }
  return next;
}

/** The task that follows has an id of its own that every device works out the same, so ticking twice makes one. */
export const nextId = (id: string, day: string): string => `${id.replace(/-r\d{8}$/, '').slice(0, 50)}-r${day.replaceAll('-', '')}`;

const EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const weekdayName = (day: number, lang: 'en' | 'id'): string => (lang === 'id' ? ID : EN)[day];

export function repeatLabel(repeat: string, lang: 'en' | 'id'): string {
  const id = lang === 'id';
  if (repeat === 'daily') return id ? 'Tiap hari' : 'Every day';
  if (repeat === 'weekdays') return id ? 'Tiap hari kerja' : 'Every weekday';
  if (repeat.startsWith('monthly:')) {
    const n = Number(repeat.slice(8));
    const end = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
    return id ? `Tiap tanggal ${n}` : `Every month on the ${n}${end}`;
  }
  // The week starts on Monday here.
  const days = repeatDays(repeat).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => weekdayName(d, lang));
  return `${id ? 'Tiap ' : 'Every '}${days.length > 1 ? `${days.slice(0, -1).join(', ')} ${id ? 'dan' : 'and'} ${days[days.length - 1]}` : days[0]}`;
}
