import type { TodoItem } from '../types/workspace';
import { dayPlus, repeatFrom } from './repeat.ts';

/** When a task is due. A time and a repeat both need a day, so choosing one without a day picks the first that fits. */
export type Timing = Pick<TodoItem, 'dueDate' | 'dueTime' | 'repeat'>;

export const withDay = (now: Timing, dueDate: string | undefined): Timing => (dueDate ? { ...now, dueDate } : { dueDate: undefined, dueTime: undefined, repeat: undefined });

export function withTime(now: Timing, dueTime: string | undefined, today: string, clockNow: string): Timing {
  return { ...now, dueTime, dueDate: now.dueDate ?? (dueTime ? (dueTime <= clockNow ? dayPlus(today, 1) : today) : undefined) };
}

export function withRepeat(now: Timing, repeat: string | undefined, today: string): Timing {
  return { ...now, repeat, dueDate: repeat ? repeatFrom(repeat, now.dueDate && now.dueDate > today ? now.dueDate : today) : now.dueDate };
}

export const clockNow = (now = new Date()): string => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
