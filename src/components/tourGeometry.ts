// The same objects travel from the page into the display and back out again.
export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export function between(p: number, from: number, to: number) {
  const t = clamp((p - from) / (to - from));
  return t * t * (3 - 2 * t);
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export type Pose = { x: number; y: number; width: number; angle: number };
const pose = (x: number, y: number, width: number, angle: number): Pose => ({ x, y, width, angle });
export const pieces = ['photo', 'note', 'colors', 'bear', 'print'] as const;
export type Piece = typeof pieces[number];

export function tourFrame(w: number, h: number, mobile: boolean, p: number) {
  const gather = between(p, .05, .98);
  const scatter = between(p, 1.13, 1.92);
  const finish = between(p, 2.15, 2.91);
  // Portrait tablets use the phone layout so the canvas stays legible.
  const handheld = mobile || w < h * 1.06;
  const portrait = handheld ? 1 : finish;
  const laptopHeight = Math.min(h * .63, w * .48);
  const phoneHeight = Math.min(h * .65, w * 1.72, 770);
  const width = mix(laptopHeight * 1.6, Math.min(w * .855, Math.max(194, phoneHeight * .49)), portrait);
  const height = mix(laptopHeight, phoneHeight, portrait);
  const left = (w - width) / 2;
  const top = h * .46 - height / 2;
  const screen = { width, height, left, top };
  const size = Math.min(w, h * 1.95);
  const small = Math.min(w, h * .57);
  const at = (x: number, y: number, fraction: number, angle = 0) =>
    pose(left + x * width, top + y * height, width * fraction, angle);

  const start = {
    photo: mobile ? pose(w*.19, h*.119, small*.28, -12) : pose(w*.123, h*.285, size*.144, -11),
    note: mobile ? pose(w*.81, h*.124, small*.245, 9) : pose(w*.875, h*.252, size*.132, 9),
    colors: mobile ? pose(w*.226, h*.84, small*.36, 9) : pose(w*.183, h*.764, size*.156, 9),
    bear: mobile ? pose(w*.808, h*.84, small*.29, -5) : pose(w*.838, h*.738, size*.157, -6),
    print: pose(w*.5, h*1.48, size*.26, 26),
  };
  const board = {
    photo: handheld ? at(.265, .365, .405, -6) : at(.188, .544, .268, -6),
    note: at(.78, .12, 0, 30),
    colors: handheld ? at(.50, .745, .77) : at(.814, .53, .30, 4),
    bear: handheld ? at(.49, .499, .23, -7) : at(.635, .773, .137, -8),
    print: handheld ? at(.728, .358, .39, 4) : at(.487, .55, .264, 2),
  };
  const canvas = {
    photo: handheld ? at(.24, .345, .33, -5) : at(.176, .48, .222, -5),
    note: handheld ? at(.713, .72, .436, 5) : at(.8, .632, .242, 5),
    colors: handheld ? at(.73, .334, .41, 3) : at(.493, .331, .27, 3),
    bear: handheld ? at(.233, .744, .32, -7) : at(.423, .747, .174, -8),
    print: at(.5, .33, 0, 34),
  };
  // Only spread the artwork beside the phone when it has room to clear the bezel.
  const wing = mobile ? 0 : Math.min((w - width) * .34, h * .325);
  const tasks = {
    photo: pose(left - wing * .76, h*.343, wing*.81, -12),
    note: at(.8, .72, 0, 30),
    colors: pose(left - wing * .709, h*.66, wing*.83, 8),
    bear: pose(left + width + wing * .745, h*.472, wing*.9, 10),
    print: at(.5, .5, 0, 0),
  };
  function position(key: Piece): Pose {
    const [a, b, t] = p < 1 ? [start[key], board[key], gather] :
      p < 2 ? [board[key], canvas[key], scatter] : [canvas[key], tasks[key], finish];
    const arc = Math.sin(t * Math.PI) * (key === 'photo' || key === 'colors' ? -1 : 1);
    return pose(mix(a.x, b.x, t), mix(a.y, b.y, t) + arc * h * .066,
      mix(a.width, b.width, t), mix(a.angle, b.angle, t) + arc * 17);
  }
  return { screen, position, canvas, portrait, handheld, scatter, finish };
}

// The laptop has a wide, staggered composition. On a phone the cards form
// two rows, so bend across each link instead of always bending vertically.
export function wireControls(
  a: Pose, b: Pose, screen: ReturnType<typeof tourFrame>['screen'],
  handheld: boolean, route: 'top' | 'bottom' | 'side',
) {
  if (!handheld) {
    const bend = screen.height * (route === 'top' ? .26 : -.26);
    return [a.x, a.y + bend, b.x, b.y + bend];
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const curvature = (route === 'bottom' ? -1 : 1) *
    Math.min(.42, screen.width * .19 / Math.max(1, Math.hypot(dx, dy)));
  const { left, top, width, height } = screen;
  const point = (t: number) => [
    Math.max(left + width * .04, Math.min(left + width * .96, a.x + dx * t - dy * curvature)),
    Math.max(top + height * .16, Math.min(top + height * .96, a.y + dy * t + dx * curvature)),
  ];
  return [...point(.22), ...point(.78)];
}

// Include the photo's tape and flower. The short palette can sit closer to the toolbar.
export function keepOnScreen(key: Piece, pose: Pose, screen: ReturnType<typeof tourFrame>['screen'], dx: number, dy: number) {
  const margin = pose.width * .56;
  const right = key === 'photo' ? pose.width * .7 : margin;
  const vertical = pose.width * (key === 'colors' ? .25 : key === 'photo' ? .66 : .56);
  return {
    x: Math.min(screen.left + screen.width - right, Math.max(screen.left + margin, pose.x + dx)),
    y: Math.min(screen.top + screen.height - vertical, Math.max(screen.top + screen.height * .14 + vertical, pose.y + dy)),
  };
}
