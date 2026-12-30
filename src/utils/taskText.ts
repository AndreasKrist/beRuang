import { dayPlus, isDay, repeatFrom, weekdayOf } from './repeat.ts';

/*
 * Reads when a task is due out of what someone types, in English and Indonesian at once: "send the report tomorrow 3pm",
 * "kirim laporan besok jam 3", "olahraga tiap senin". Only clear phrases count: a wrong guess costs more than none, and
 * the person sees the guess before it is saved. What was understood is taken out of the title.
 */

export interface TaskGuess { title: string; dueDate?: string; dueTime?: string; repeat?: string }

const DAYS: [RegExp, number][] = [
  [/^(?:minggu|ahad|sun(?:day)?s?)$/, 0], [/^(?:senin|mon(?:day)?s?)$/, 1], [/^(?:selasa|tue(?:s(?:day)?)?s?)$/, 2], [/^(?:rabu|wed(?:nesday)?s?)$/, 3],
  [/^(?:kamis|thu(?:r(?:s(?:day)?)?)?s?)$/, 4], [/^(?:jum'?at|fri(?:day)?s?)$/, 5], [/^(?:sabtu|sat(?:urday)?s?)$/, 6],
];
const dayOf = (word: string): number => DAYS.find(([re]) => re.test(word.toLowerCase()))?.[1] ?? -1;
const FULL = "minggu|ahad|senin|selasa|rabu|kamis|jum'?at|sabtu|sunday|monday|tuesday|wednesday|thursday|friday|saturday";
/** "sun" and "sat" are also ordinary words, so short names only count after "every", "on" and the like. */
const SHORT = `${FULL}|sundays|mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sun|mon|tues?|wed|thurs?|fri|sat`;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'mei|may', 'jun', 'jul', 'ag|au', 'sep', 'okt|oct', 'nov', 'des|dec'].map((m) => new RegExp(`^(?:${m})`));
const MONTH = 'jan(?:uari|uary)?|feb(?:ruari|ruary)?|mar(?:et|ch)?|apr(?:il)?|mei|may|jun[ie]?|jul[iy]?|agu(?:stus)?|ags|agt|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cs](?:ember)?';
const monthOf = (word: string): number => MONTHS.findIndex((re) => re.test(word.toLowerCase())) + 1;

const PART = 'pagi|siang|sore|malam|morning|noon|afternoon|evening|night';
/** What "tomorrow morning" means as a time. */
const PART_TIME: Record<string, string> = { pagi: '08:00', morning: '08:00', siang: '12:00', noon: '12:00', afternoon: '15:00', sore: '16:00', evening: '19:00', malam: '19:00', night: '19:00' };

const pad = (n: number) => String(n).padStart(2, '0');
const makeDay = (y: number, m: number, d: number): string | null => { const day = `${y}-${pad(m)}-${pad(d)}`; return isDay(day) ? day : null; };

/** Hours as people say them: "3" on its own is in the afternoon, "7" in the morning, "12 malam" the end of the day. */
function clock(hour: number, minute: number, part?: string): string | null {
  let h = hour;
  const p = part?.toLowerCase().replace(/\./g, '');
  if (minute > 59 || h > 24) return null;
  if (p && h > 12) return h < 24 ? `${pad(h)}:${pad(minute)}` : null;
  if (p === 'am' || p === 'pagi' || p === 'morning') h %= 12;
  else if (p === 'pm' || p === 'sore' || p === 'afternoon' || p === 'evening') h = (h % 12) + 12;
  else if (p === 'siang' || p === 'noon') h = h <= 4 ? h + 12 : h;
  else if (p === 'malam' || p === 'night') { if (h === 12) return '23:59'; if (h >= 5) h += 12; }
  else if (h >= 1 && h <= 6) h += 12;
  if (h === 24) return '23:59';
  return `${pad(h)}:${pad(minute)}`;
}

export function readTask(text: string, now = new Date()): TaskGuess | null {
  const original = text.replace(/\s+/g, ' ').trim();
  // Addresses and quoted words belong to the title.
  let rest = original.replace(/\S+:\/\/\S+|"[^"]*"|“[^”]*”/g, (m) => '\u0001'.repeat(m.length));
  const today = makeDay(now.getFullYear(), now.getMonth() + 1, now.getDate())!;
  const nowTime = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const taken: [number, number][] = [];
  let due: string | undefined;
  let time: string | undefined;
  let repeat: string | undefined;

  /** Runs `use` on the first match that it accepts, and takes that match out of the title. */
  const take = (pattern: string, use: (m: string[]) => boolean) => {
    // The character before is matched along: older Safari has no way to only look back at it.
    const re = new RegExp(`(^|[^\\p{L}\\p{N}\\u0001])(${pattern})(?![\\p{L}\\p{N}\\u0001])`, 'giu');
    for (let m = re.exec(rest); m; m = re.exec(rest)) {
      const [, before, ...found] = m;
      const at = m.index + before.length;
      if (!found[0] || !use(found)) { re.lastIndex = at + 1; continue; }
      taken.push([at, at + found[0].length]);
      rest = rest.slice(0, at) + '\u0002'.repeat(found[0].length) + rest.slice(at + found[0].length);
      return true;
    }
    return false;
  };
  const partOf = (word?: string) => { if (word && !time) time = PART_TIME[word.toLowerCase()]; };
  const setDay = (day: string | null) => { if (!day) return false; due = day; return true; };

  // ── again and again ──
  const every = '(?:tiap|setiap|every|each)';
  const list = `(?:${SHORT})(?:\\s*(?:,|&|\\+|dan|and)\\s*(?:(?:hari|every|tiap)\\s+)?(?:${SHORT}))*`;
  void (take(`${every}\\s+(?:hari\\s+kerja|weekdays?|work(?:ing)?\\s?days?)`, () => { repeat = 'weekdays'; return true; })
    || take(`${every}\\s+(?:tanggal|tgl)\\s*(\\d{1,2})|${every}\\s+(?:month\\s+on\\s+the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+the\\s+month)?`, (m) => { const n = Number(m[1] ?? m[2]); if (n < 1 || n > 31) return false; repeat = `monthly:${n}`; return true; })
    || take(`${every}\\s+(?:hari\\s+)?(minggu|sunday)\\s+(${PART})`, (m) => { repeat = 'weekly:0'; partOf(m[2]); return true; })
    // "tiap minggu" is every week, "tiap hari minggu" is every Sunday.
    || take(`${every}\\s+(?:minggu|week)(?!\\s*(?:,|&|dan|and)\\s*(?:${SHORT}))|seminggu\\s+sekali|once\\s+a\\s+week`, () => { repeat = 'weekly'; return true; })
    || take(`${every}\\s+(?:hari\\s+)?(${list})(?:\\s+(${PART}))?`, (m) => {
      const days = [...new Set(m[1].split(/\s*(?:,|&|\+|\bdan\b|\band\b)\s*/i).map((w) => dayOf(w.replace(/^(?:hari|every|tiap)\s+/i, ''))))].sort();
      if (days.includes(-1)) return false;
      repeat = days.length === 7 ? 'daily' : `weekly:${days.join(',')}`; partOf(m[2]); return true;
    })
    || take(`${every}\\s+(?:hari|day)(?:\\s+(${PART}))?|${every}\\s+(${PART})`, (m) => { repeat = 'daily'; partOf(m[1] ?? m[2]); return true; })
    || take(`${every}\\s+(?:bulan|month)|sebulan\\s+sekali|once\\s+a\\s+month`, () => { repeat = 'monthly'; return true; }));

  // ── which day ──
  const lead = '(?:(?:on|by|due|this|pada|untuk|hari|paling\\s+lambat)\\s+)*';
  const tail = `(?:\\s+(${PART}))?`;
  const week = (weekday: number) => dayPlus(today, ((weekday - weekdayOf(today) + 7) % 7) || 7);
  const monday = dayPlus(today, ((8 - weekdayOf(today)) % 7) || 7);
  void (take(`${lead}(?:lusa|(?:the\\s+)?day\\s+after\\s+tomorrow)${tail}`, (m) => { partOf(m[1]); return setDay(dayPlus(today, 2)); })
    || take(`${lead}(?:besok|besuk|bsk|tomorrow|tmrw?)${tail}`, (m) => { partOf(m[1]); return setDay(dayPlus(today, 1)); })
    || take(`${lead}(?:hari\\s+ini|today)${tail}`, (m) => { partOf(m[1]); return setDay(today); })
    || take(`(?:nanti\\s+)?(pagi|siang|sore|malam)\\s+(?:ini|nanti)|nanti\\s+(pagi|siang|sore|malam)|this\\s+(morning|afternoon|evening)|(tonight)`, (m) => { partOf(m[1] ?? m[2] ?? m[3] ?? 'night'); return setDay(today); })
    || take(`${lead}(?:(${FULL})\\s+(?:depan|minggu\\s+depan)|next\\s+(${SHORT}))${tail}`, (m) => { if (/^minggu$/i.test(m[1] ?? '')) return false; partOf(m[3]); const d = dayOf(m[1] ?? m[2]); return d >= 0 && setDay(dayPlus(monday, (d + 6) % 7)); })
    || take(`${lead}(?:minggu\\s+depan|next\\s+week)`, () => setDay(monday))
    || take(`(?:dalam\\s+)?(\\d{1,3})\\s+(hari|minggu)\\s+lagi|in\\s+(\\d{1,3})\\s+(day|week)s?`, (m) => setDay(dayPlus(today, Number(m[1] ?? m[3]) * (/minggu|week/i.test(m[2] ?? m[4]) ? 7 : 1))))
    || take(`${lead}(\\d{4}-\\d\\d-\\d\\d)`, (m) => isDay(m[1]) && setDay(m[1]))
    || take(`${lead}(?:tanggal\\s+|tgl\\.?\\s*|the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH})|(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:,?\\s+(20\\d\\d))?${tail}`, (m) => {
      const month = monthOf(m[2] ?? m[3]); const day = Number(m[1] ?? m[4]); const year = Number(m[5]) || now.getFullYear();
      const found = makeDay(year, month, day);
      if (!found) return false;
      partOf(m[6]);
      return setDay(!m[5] && found < today ? makeDay(year + 1, month, day) : found);
    })
    || take(`${lead}(?:tanggal\\s+|tgl\\.?\\s*)(\\d{1,2})/(\\d{1,2})(?:/(20\\d\\d))?`, (m) => {
      const found = makeDay(Number(m[3]) || now.getFullYear(), Number(m[2]), Number(m[1]));
      return setDay(found && !m[3] && found < today ? makeDay(now.getFullYear() + 1, Number(m[2]), Number(m[1])) : found);
    })
    || take(`${lead}(?:tanggal\\s+|tgl\\.?\\s*)(\\d{1,2})(?![/:.]\\d)|on\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)`, (m) => { const n = Number(m[1] ?? m[2]); return n >= 1 && n <= 31 && setDay(repeatFrom(`monthly:${n}`, today)); })
    || take(`${lead}(${FULL})\\s+ini`, (m) => { const d = dayOf(m[1]); return setDay(d === weekdayOf(today) ? today : week(d)); })
    || take(`${lead}(${FULL})${tail}`, (m) => {
      partOf(m[2]); return setDay(week(dayOf(m[1])));
    })
    || take(`(?:on|by|this)\\s+(${SHORT})${tail}`, (m) => { partOf(m[2]); return setDay(week(dayOf(m[1]))); }));

  // ── what time ──
  const soon = "(?=\\s*(?:$|[,.;!\\u0002]))";
  const at = (h: string, min: string | undefined, part?: string) => { const t = clock(Number(h), Number(min ?? 0), part); if (!t) return false; time = t; return true; };
  void (take(`(?:pada\\s+)?(?:jam|pukul|pkl\\.?)\\s+setengah\\s+(\\d{1,2})(?:\\s+(pagi|siang|sore|malam))?`, (m) => { const h = Number(m[1]); return h >= 1 && h <= 12 && at(String(h === 1 ? 12 : h - 1), '30', m[2]); })
    || take(`(?:pada\\s+)?(?:jam|pukul|pkl\\.?)\\s*(\\d{1,2})(?:[:.](\\d\\d))?(?:\\s*(pagi|siang|sore|malam))?`, (m) => (m[2] && !m[3] && Number(m[1]) < 24 && m[1].length === 2 ? at(m[1], m[2], 'as is') : at(m[1], m[2], m[3])))
    || take(`(?:(?:at|by|@)\\s*)?(\\d{1,2})(?:[:.](\\d\\d))?\\s*([ap]\\.?m\\.?)`, (m) => Number(m[1]) >= 1 && Number(m[1]) <= 12 && at(m[1], m[2], m[3]))
    || take(`(?:(?:at|by|@)\\s*)?(\\d{1,2}):(\\d\\d)(?:\\s*(pagi|siang|sore|malam))?`, (m) => { if (Number(m[1]) > 23 || Number(m[2]) > 59) return false; if (m[3]) return at(m[1], m[2], m[3]); time = `${pad(Number(m[1]))}:${m[2]}`; return true; })
    || take(`(\\d{1,2})\\s+(pagi|siang|sore|malam)`, (m) => { const h = Number(m[1]); return h >= 1 && h <= 12 && !(m[2].toLowerCase() === 'malam' && h < 6) && at(m[1], undefined, m[2]); })
    || take(`(?:at|@)\\s*(\\d{1,2})${soon}`, (m) => Number(m[1]) <= 23 && at(m[1], undefined)));

  if (!due && !time && !repeat) return null;

  if (repeat) {
    const passed = time !== undefined && time <= nowTime;
    const from = due ?? (passed ? dayPlus(today, 1) : today);
    if (repeat === 'weekly') repeat = `weekly:${weekdayOf(due ?? today)}`;
    if (repeat === 'monthly') repeat = `monthly:${Number((due ?? today).slice(8))}`;
    due = repeatFrom(repeat, from);
  } else if (!due) due = time! > nowTime ? today : dayPlus(today, 1);

  let title = original;
  for (const [a, b] of taken.sort((x, y) => y[0] - x[0])) title = `${title.slice(0, a)} ${title.slice(b)}`;
  title = title.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:.\-–]+|[\s,;:\-–]+$/g, '').replace(/,(?:\s*,)+/g, ',').trim();
  // Nothing left to do: then the words were the task.
  if (!title) return null;
  return { title, dueDate: due, ...(time ? { dueTime: time } : {}), ...(repeat ? { repeat } : {}) };
}

/** Text that starts as a task: `[] milk`, `- [ ] milk`, `todo: milk`, `tugas: susu`. The rest of it, or null. */
export function readTodoPrefix(text: string): string | null {
  const m = /^\s*(?:(?:[-*]\s*)?\[\s?\]|(?:todo|to-do|task|tugas)\s*:)\s*(\S[\s\S]*)$/i.exec(text);
  return m ? m[1].trim() : null;
}

/**
 * Tasks in a captured text: one line that starts as a task, with any lines below it as its note, or several such lines.
 * Null when it is a thought.
 */
export function readTodoLines(text: string): { line: string; note?: string }[] | null {
  const [first, ...rest] = text.trim().split('\n').map((l) => l.trim());
  const line = readTodoPrefix(first ?? '');
  if (!line) return null;
  const more = rest.filter(Boolean);
  const tasks = more.map(readTodoPrefix);
  if (tasks.every((t) => t !== null)) return [{ line }, ...tasks.map((t) => ({ line: t! }))];
  return [{ line, note: rest.join('\n').trim() }];
}
