import React, { useEffect, useRef } from 'react';

const VERTEX = 'attribute vec2 at; void main() { gl_Position = vec4(at, 0., 1.); }';

// Light dissolving into smoke, like a film still. Measured in pixels from the
// bottom, so the dark part stays put while the card grows.
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float ratio, time;
uniform vec3 glow;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fractal(vec2 p) {
  float sum = 0., size = .5;
  for (int i = 0; i < 5; i++) {
    sum += size * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p;
    size *= .5;
  }
  return sum;
}

void main() {
  vec2 p = gl_FragCoord.xy / ratio;
  float u = p.x / size.x;
  vec2 q = p / 210.;
  float warp = fractal(q * 1.2 - time * .03);
  float n = fractal(q + vec2(time * .045, -time * .03) + warp * 1.2);

  // The shade is a soft cloud, deepest behind the links at the bottom middle.
  // It thins toward the corners, so there is never a flat dark block.
  float lift = 52. * smoothstep(.3, .85, u) + (n - .5) * 170. * (.3 + .7 * u);
  float side = smoothstep(.2, .56, abs(u - .5) + (n - .5) * .3);
  float t = clamp((p.y - lift + 34. + 78. * side) / 470., 0., 1.);
  vec3 paper = vec3(.992, .984, .96);

  // No solid black anywhere. It starts as charcoal and thins out as it spreads,
  // with every step overlapping the next so no edge shows.
  // The color darkens through its own deeper, richer shade, never through gray,
  // which would turn yellow into olive.
  vec3 rich = pow(glow, vec3(1.75)) * .86;
  vec3 warm = mix(vec3(.175, .16, .155), rich * .5 + .05, smoothstep(0., .2, t));
  warm = mix(warm, rich, smoothstep(.08, .32, t));
  warm = mix(warm, glow, smoothstep(.2, .44, t));
  warm = mix(warm, mix(glow, paper, .55), smoothstep(.36, .68, t));
  warm = mix(warm, paper, smoothstep(.55, 1., t));

  vec3 silver = mix(vec3(.19, .185, .185), vec3(.5, .49, .475), smoothstep(0., .3, t));
  silver = mix(silver, vec3(.8, .79, .765), smoothstep(.14, .5, t));
  silver = mix(silver, paper, smoothstep(.4, 1., t));

  float gold = smoothstep(.08, .74, u * .9 + (n - .42) * 1.2);
  vec3 color = mix(silver, warm, gold);

  // Thin gray smoke in the silver and soft light everywhere else.
  float smoke = fractal(q * vec2(.8, 1.25) - vec2(time * .02, time * .035) + warp);
  float middle = smoothstep(.2, .5, t) * (1. - smoothstep(.6, 1., t));
  color = mix(color, vec3(.56, .55, .535), .3 * smoothstep(.46, .74, smoke) * middle * (1. - gold));
  color = mix(color, paper, .55 * smoothstep(.64, .2, smoke) * smoothstep(.16, .55, t));

  // Dark glows such as blue need a little more light behind the labels.
  float dim = 1. - smoothstep(.34, .62, dot(glow, vec3(.3, .59, .11)));
  color = mix(color, paper, .5 * dim * (1. - smoothstep(.4, .8, u)) * smoothstep(110., 175., p.y));

  // A faint, steady shadow behind the links keeps them readable as it all drifts.
  vec2 links = vec2((u - .5) / .3, (p.y - 34.) / 38.);
  color = mix(color, vec3(.2, .188, .182), .62 * exp(-dot(links, links)));

  // Film grain, strongest in the middle tones.
  float grain = hash(gl_FragCoord.xy + floor(time * 9.) * vec2(37., 17.)) - .5;
  float light = dot(color, vec3(.3, .59, .11));
  color += grain * mix(.035, .13, 4. * light * (1. - light));
  gl_FragColor = vec4(color, 1.);
}`;

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** A slowly drifting, grainy gradient that fills its parent. */
export function GrainGlow({ color }: { color: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(toRgb(color));
  const wake = useRef(() => {});
  target.current = toRgb(color);

  useEffect(() => { wake.current(); }, [color]);

  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) {
      // The plain gradient in the stylesheet shows instead.
      el.hidden = true;
      return;
    }
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      el.hidden = true;
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'at');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    const [size, ratio, time, glow] = ['size', 'ratio', 'time', 'glow'].map(uniform);

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scale = Math.min(1.5, window.devicePixelRatio || 1);
    const now = [...target.current];
    let frame = 0;
    let last = 0;

    const draw = (ms: number) => {
      const { clientWidth: w, clientHeight: h } = el.parentElement!;
      if (!w || !h) return;
      const pw = Math.round(w * scale);
      const ph = Math.round(h * scale);
      if (el.width !== pw || el.height !== ph) {
        el.width = pw;
        el.height = ph;
        gl.viewport(0, 0, pw, ph);
      }
      target.current.forEach((c, i) => { now[i] += (c - now[i]) * (still ? 1 : 0.09); });
      gl.uniform2f(size, w, h);
      gl.uniform1f(ratio, scale);
      gl.uniform1f(time, still ? 8 : 8 + ms / 1000);
      gl.uniform3f(glow, now[0], now[1], now[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const loop = (ms: number) => {
      frame = requestAnimationFrame(loop);
      // Thirty frames a second is plenty for something this slow.
      if (ms - last < 30) return;
      last = ms;
      draw(ms);
    };
    wake.current = () => { if (still) draw(0); };
    if (!still) frame = requestAnimationFrame(loop);
    // Redraw in the same frame the card changes height, so it never flashes.
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => draw(last));
    resize?.observe(el.parentElement!);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
    };
  }, []);

  return <canvas ref={canvas} className="grain-glow" aria-hidden="true" />;
}
