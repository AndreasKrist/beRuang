/* Clocks in other time zones, for work the server does at someone's own time of day. */

export function isZone(timeZone: string): boolean {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The day and the minute of the day that a clock there shows. */
export function clockIn(timeZone: string, at: number): { day: string; minutes: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}

/** The next moment after `now` when a clock there shows this minute of the day. */
export function nextAt(minutes: number, timeZone: string, now: number): number {
  const wall = (at: number) => { const c = clockIn(timeZone, at); return Date.parse(`${c.day}T00:00:00Z`) + c.minutes * 60_000; };
  const today = Date.parse(`${clockIn(timeZone, now).day}T00:00:00Z`) + minutes * 60_000;
  for (let i = 0; i < 4; i++) {
    const wanted = today + i * 86_400_000;
    // The distance to Greenwich, looked up again near the answer: clocks change twice a year in many places.
    let at = wanted - (wall(now) - Math.floor(now / 60_000) * 60_000);
    at = wanted - (wall(at) - at);
    if (at > now) return at;
  }
  return now + 86_400_000;
}
