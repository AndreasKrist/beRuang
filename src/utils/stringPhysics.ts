export interface Point { x: number; y: number }
interface Knot extends Point { px: number; py: number }

export interface Cord { knots: Knot[]; length: number }

const KNOTS = 11;

/** A piece of string between two points, with a little slack to hang from. */
export function makeCord(a: Point, b: Point): Cord {
  const knots = Array.from({ length: KNOTS }, (_, i) => {
    const t = i / (KNOTS - 1);
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    return { x, y, px: x, py: y };
  });
  return { knots, length: slack(a, b) };
}

const slack = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) * 1.07 + 16;

/** Moves the string one step and returns how much it is still swinging. */
export function stepCord(cord: Cord, a: Point, b: Point, dt: number): number {
  const { knots } = cord;
  // The string pays out and reels in a little late, which makes it feel elastic.
  cord.length += (slack(a, b) - cord.length) * Math.min(1, 0.16 * dt);
  const part = cord.length / (KNOTS - 1);
  let motion = 0;
  for (let i = 1; i < KNOTS - 1; i++) {
    const k = knots[i];
    const vx = (k.x - k.px) * 0.965;
    const vy = (k.y - k.py) * 0.965;
    k.px = k.x;
    k.py = k.y;
    k.x += vx;
    k.y += vy + 0.42 * dt * dt;
    motion = Math.max(motion, Math.abs(vx) + Math.abs(vy));
  }
  for (let round = 0; round < 9; round++) {
    Object.assign(knots[0], { x: a.x, y: a.y });
    Object.assign(knots[KNOTS - 1], { x: b.x, y: b.y });
    for (let i = 0; i < KNOTS - 1; i++) {
      const p = knots[i];
      const q = knots[i + 1];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy) || 0.001;
      const pull = (d - part) / d / 2;
      p.x += dx * pull;
      p.y += dy * pull;
      q.x -= dx * pull;
      q.y -= dy * pull;
    }
  }
  Object.assign(knots[0], { x: a.x, y: a.y });
  Object.assign(knots[KNOTS - 1], { x: b.x, y: b.y });
  return motion;
}

export function cordPath({ knots }: Cord): string {
  const f = (n: number) => n.toFixed(1);
  let d = `M${f(knots[0].x)} ${f(knots[0].y)}`;
  for (let i = 1; i < knots.length - 1; i++) {
    d += `Q${f(knots[i].x)} ${f(knots[i].y)} ${f((knots[i].x + knots[i + 1].x) / 2)} ${f((knots[i].y + knots[i + 1].y) / 2)}`;
  }
  const end = knots[knots.length - 1];
  return `${d}L${f(end.x)} ${f(end.y)}`;
}
