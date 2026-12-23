import type { CanvasKit, Image as SkImage } from 'canvaskit-wasm';
import { LENS_FINE, LENS_QUICK, lensBlur, lensSize, type LensJob, type LensPlace } from '../model/lens';
import type { Bokeh } from '../model/types';

/** A blurred picture, and how large it is worked out. */
export interface Soft { image: SkImage; cols: number; rows: number }
interface Wish extends LensPlace { imageId: string; image: SkImage; bokeh: Bokeh; most: number; key: string }
interface Slot { key: string; soft: Soft | null; timer: number }

/** How long a slider has to rest before the good version is made. */
const REST = 220;
const KEPT = 24;

/** Blurred pictures. One is made at a time, always the newest that was asked for, and the last one stays up meanwhile. */
export class Lenses {
  private ck: CanvasKit;
  private onReady: () => void;
  private worker: Worker | null = null;
  private kept = new Map<string, Soft>();
  /** What each layer shows now. It may still be the one from before. */
  private slots = new Map<string, Slot>();
  private wishes = new Map<string, { wish: Wish; done: ((soft: Soft) => void)[] }>();
  private running = false;
  private source: { key: string; px: Uint8ClampedArray } | null = null;

  constructor(ck: CanvasKit, onReady: () => void) {
    this.ck = ck;
    this.onReady = onReady;
  }

  private wish(imageId: string, image: SkImage, bokeh: Bokeh, { box, width, height }: LensPlace, most: number): Wish {
    const n = (v: number) => Math.round(v * 100) / 100;
    const key = [imageId, most, n(box.x), n(box.y), n(box.width), n(box.height), n(width), n(height), bokeh.radius, bokeh.lights, bokeh.focus].join();
    return { imageId, image, bokeh, box, width, height, most, key };
  }

  /** For the screen: gives what there is right now and sees to the rest later. */
  show(slot: string, imageId: string, image: SkImage, bokeh: Bokeh, place: LensPlace): Soft | null {
    const fine = this.wish(imageId, image, bokeh, place, LENS_FINE);
    const ready = this.kept.get(fine.key);
    const at = this.slots.get(slot) ?? { key: '', soft: null, timer: 0 };
    this.slots.set(slot, at);
    if (ready) {
      window.clearTimeout(at.timer);
      at.key = fine.key;
      at.soft = this.use(fine.key, ready);
      return ready;
    }
    if (at.key !== fine.key) {
      at.key = fine.key;
      window.clearTimeout(at.timer);
      const put = (soft: Soft) => { if (at.key === fine.key || !at.soft) { at.soft = soft; this.onReady(); } };
      // The rough one is also shown when the slider has moved on by then, so something always moves along.
      this.ask(`${slot} quick`, this.wish(imageId, image, bokeh, place, LENS_QUICK), (soft) => { at.soft = soft; this.onReady(); });
      at.timer = window.setTimeout(() => this.ask(`${slot} fine`, fine, put), REST);
    }
    return at.soft && this.alive(at.soft) ? at.soft : null;
  }

  /** For a file: the good version, whatever it takes. */
  now(imageId: string, image: SkImage, bokeh: Bokeh, place: LensPlace): Soft | null {
    const wish = this.wish(imageId, image, bokeh, place, LENS_FINE);
    const ready = this.kept.get(wish.key);
    if (ready) return this.use(wish.key, ready);
    const job = this.job(wish);
    return job && this.keep(wish, lensBlur(job), job);
  }

  /** Makes the good version ahead of an export, without holding up the page. */
  prepare(slot: string, imageId: string, image: SkImage, bokeh: Bokeh, place: LensPlace): Promise<void> {
    const wish = this.wish(imageId, image, bokeh, place, LENS_FINE);
    if (this.kept.has(wish.key)) return Promise.resolve();
    return new Promise((done) => this.ask(`${slot} file ${wish.key}`, wish, () => done()));
  }

  private alive = (soft: Soft): boolean => [...this.kept.values()].includes(soft);
  private use(key: string, soft: Soft): Soft {
    this.kept.delete(key);
    this.kept.set(key, soft);
    return soft;
  }

  private ask(slot: string, wish: Wish, done: (soft: Soft) => void): void {
    // Something that was asked for earlier and hasn't begun yet is no longer needed.
    this.wishes.set(slot, { wish, done: [done] });
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    for (;;) {
      // Rough versions first: someone is looking at those.
      const next = [...this.wishes].sort(([, a], [, b]) => a.wish.most - b.wish.most)[0];
      if (!next) break;
      const [slot, { wish, done }] = next;
      this.wishes.delete(slot);
      let soft = this.kept.get(wish.key) ?? null;
      if (!soft) {
        const job = this.job(wish);
        const px = job && await this.away(job);
        if (this.gone) return;
        soft = px ? this.keep(wish, px, job) : null;
      }
      if (soft) for (const f of done) f(soft);
    }
    this.running = false;
  }

  /** In the worker. Browsers without one do it here, which is slow but right. */
  private away(job: LensJob): Promise<Uint8ClampedArray> {
    if (!this.worker) {
      try { this.worker = new Worker(new URL('./lensWorker.ts', import.meta.url), { type: 'module' }); } catch { return Promise.resolve(lensBlur(job)); }
    }
    const { worker } = this;
    return new Promise((done) => {
      worker.onmessage = (e: MessageEvent<Uint8ClampedArray>) => done(e.data);
      worker.onerror = () => { this.worker?.terminate(); this.worker = null; done(lensBlur(job)); };
      worker.postMessage(job);
    });
  }

  /** The picture in the size to work at. */
  private job({ imageId, image, most, bokeh, box, width, height }: Wish): LensJob | null {
    const { ck } = this;
    const { cols, rows } = lensSize(image.width(), image.height(), most, (bokeh.radius * image.width()) / Math.max(1, box.width));
    const key = `${imageId} ${cols} ${rows}`;
    if (this.source?.key !== key) {
      const surface = ck.MakeSurface(cols, rows);
      if (!surface) return null;
      const c = surface.getCanvas();
      const paint = new ck.Paint();
      c.clear(ck.TRANSPARENT);
      c.drawImageRectOptions(image, ck.LTRBRect(0, 0, image.width(), image.height()), ck.XYWHRect(0, 0, cols, rows), ck.FilterMode.Linear, ck.MipmapMode.Linear, paint);
      const px = c.readPixels(0, 0, { width: cols, height: rows, alphaType: ck.AlphaType.Premul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB });
      paint.delete();
      surface.delete();
      if (!px) return null;
      this.source = { key, px: new Uint8ClampedArray(px as Uint8Array) };
    }
    return { px: this.source.px, cols, rows, bokeh, box, width, height };
  }

  private keep(wish: Wish, px: Uint8ClampedArray, { cols, rows }: { cols: number; rows: number }): Soft | null {
    const { ck } = this;
    const image = ck.MakeImage({ width: cols, height: rows, alphaType: ck.AlphaType.Premul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB }, new Uint8Array(px.buffer, px.byteOffset, px.byteLength), cols * 4);
    if (!image) return null;
    const soft = { image, cols, rows };
    this.kept.set(wish.key, soft);
    const shown = new Set([...this.slots.values()].map((s) => s.soft));
    for (const [key, old] of this.kept) {
      if (this.kept.size <= KEPT) break;
      if (old === soft || shown.has(old)) continue;
      old.image.delete();
      this.kept.delete(key);
    }
    return soft;
  }

  /** Forgets layers that are gone. */
  sweep(has: (nodeId: string) => boolean): void {
    for (const [slot, s] of this.slots) if (!has(slot.split(':')[0])) { window.clearTimeout(s.timer); this.slots.delete(slot); }
  }

  private gone = false;
  dispose(): void {
    this.gone = true;
    this.worker?.terminate();
    for (const s of this.slots.values()) window.clearTimeout(s.timer);
    for (const s of this.kept.values()) s.image.delete();
    this.kept.clear();
    this.slots.clear();
    this.wishes.clear();
  }
}
