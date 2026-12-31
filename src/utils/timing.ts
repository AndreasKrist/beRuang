import type { TodoItem } from '../types/workspace';
import { dayPlus, repeatFrom } from './repeat.ts';

/** When a task is due. A time and a repeat both need a day, so choosing one without a day picks the first that fits. */
export type Timing = Pick<TodoItem, 'dueDate' | 'dueTime' | 'repeat'> & { /** Nobody chose the day: it only followed from the time or the repeat. */ followed?: boolean };

export const withDay = (now: Timing, dueDate: string | undefined): Timing => (dueDate ? { ...now, dueDate, followed: false } : { dueDate: undefined, dueTime: undefined, repeat: undefined, followed: false });

export function withTime(now: Timing, dueTime: string | undefined, today: string, clockNow: string): Timing {
  return { ...now, dueTime, followed: now.dueDate ? now.followed : true, dueDate: now.dueDate ?? (dueTime ? (dueTime <= clockNow ? dayPlus(today, 1) : today) : undefined) };
}

/**
 * A day someone chose stays the first time, also when it isn't one of the days it repeats on: "tomorrow" and "every
 * Monday" is tomorrow, and then every Monday. A day that only followed from the repeat moves along with it.
 */
export function withRepeat(now: Timing, repeat: string | undefined, today: string): Timing {
  if (!repeat) return { ...now, repeat };
  const followed = !now.dueDate || now.followed || now.dueDate < today || (now.repeat !== undefined && now.dueDate === repeatFrom(now.repeat, today));
  return { ...now, repeat, followed, dueDate: followed ? repeatFrom(repeat, today) : now.dueDate };
}

export const clockNow = (now = new Date()): string => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
