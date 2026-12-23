/*
 * Wikimedia turns people away who ask for many pictures at once (error 429) and wants at most two at a time.
 * So thumbnails wait their turn here. When two in a row are refused, everything rests a while. One alone is
 * probably just broken, and shouldn't make the others wait.
 */

export const AT_ONCE = 2;
export const TRIES = 3;

export class PhotoQueue {
  private busy = 0;
  private waiting: (() => void)[] = [];
  private restUntil = 0;
  private refused = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Calls `start` when it's this picture's turn, with what to call once it has loaded or not. The answer takes it out of the line. */
  add(start: (done: (ok: boolean) => void) => void, first = false): () => void {
    let stage: 'waiting' | 'loading' | 'over' = 'waiting';
    const finish = (ok: boolean | null) => {
      if (stage !== 'loading') return;
      stage = 'over';
      this.busy--;
      if (ok) this.refused = 0;
      // Commons says to wait 10 seconds. What was still on its way when the rest began doesn't make it longer.
      else if (ok === false && Date.now() >= this.restUntil && ++this.refused > 1) this.restUntil = Date.now() + 10_000 * Math.min(3, this.refused - 1);
      this.next();
    };
    const go = () => { stage = 'loading'; this.busy++; start(finish); };
    if (first) this.waiting.unshift(go); else this.waiting.push(go);
    this.next();
    return () => {
      if (stage === 'waiting') { stage = 'over'; this.waiting = this.waiting.filter((w) => w !== go); } else finish(null);
    };
  }

  private next(): void {
    const rest = this.restUntil - Date.now();
    if (rest > 0) {
      this.timer ??= setTimeout(() => { this.timer = null; this.next(); }, rest);
      return;
    }
    while (this.busy < AT_ONCE && this.waiting.length) this.waiting.shift()!();
  }
}

/** One line for the whole page, however many lists of photos there are. */
export const photoQueue = new PhotoQueue();
