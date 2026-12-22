import type { SkipReason } from '../types/workspace';
import { serverMessage } from './friendlyError.ts';
import { isPlanLimitMessage } from './planLimits.ts';

/** Thrown when the connection is gone, so there's no point in trying the rest. */
export class RestoreStopped extends Error {
  constructor() {
    super('restore-stopped');
  }
}

const isConnectionProblem = (err: unknown): boolean =>
  err instanceof Error && /Failed to fetch|NetworkError|Network error|Load failed|timed out|HTTP (429|5\d\d)/i.test(err.message);

export const reasonFor = (err: unknown): SkipReason => {
  const message = serverMessage(err, '');
  if (isPlanLimitMessage(message)) return 'limit';
  if (/Space not found/.test(message)) return 'no-space';
  return 'refused';
};

/**
 * Saves one item. The server takes a limited number of changes a minute, so a big backup waits its
 * turn. Returns null when saved, or the reason it wasn't.
 */
export async function saveOne(
  write: () => Promise<unknown>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))
): Promise<SkipReason | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      await write();
      return null;
    } catch (err) {
      const wait = /Try again in (\d+) seconds/.exec(serverMessage(err, ''));
      if (wait && attempt < 5) {
        await sleep((Number(wait[1]) + 1) * 1000);
        continue;
      }
      if (serverMessage(err, '') === serverMessage(new Error('UNAUTHORIZED'))) throw new RestoreStopped();
      if (!isConnectionProblem(err)) return reasonFor(err);
      if (attempt >= 3) throw new RestoreStopped();
      await sleep(1500 * (attempt + 1));
    }
  }
}
