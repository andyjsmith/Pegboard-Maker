/** Turns a lasso or a brush stroke on the photo into an outline of the tool. */
import { bounds, clamp, segDist, signedArea, simplifyRing, type Pt } from './geometry';
import { BACK, segment, TOOL, UNKNOWN, type Pixels, type SegmentOptions } from './segment';

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
  const pass = (a: Float32Array, b: Float32Array, len: number, lines: number, step: number, jump: number) => {
    for (let l = 0; l < lines; l++) {
      const at = (i: number) => a[l * jump + Math.max(0, Math.min(len - 1, i)) * step]!;
      let s = 0;
      for (let i = -r; i <= r; i++) s += at(i);
      for (let i = 0; i < len; i++) { b[l * jump + i * step] = s / n; s += at(i + r + 1) - at(i - r); }
    }
  };
  pass(src, tmp, w, h, 1, w);
  pass(tmp, out, h, w, w, 1);
  return out;
}

/** Marks every pixel whose centre is inside the ring. */
export function fillRing(ring: readonly Pt[], w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const xs: number[] = [], Y = y + 0.5;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (a[1] > Y !== b[1] > Y) xs.push(a[0] + ((Y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) out.fill(1, y * w + clamp(Math.ceil(xs[i]! - 0.5), 0, w), y * w + clamp(Math.ceil(xs[i + 1]! - 0.5), 0, w));
  }
  return out;
}
/** Calls `f` for every pixel within `r` of the stroke. */
function along(stroke: readonly Pt[], r: number, w: number, h: number, f: (i: number) => void): void {
  for (let s = 0; s < stroke.length; s++) {
    const a = stroke[s]!, b = stroke[Math.min(s + 1, stroke.length - 1)]!;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)); y <= Math.min(h - 1, Math.max(a[1], b[1]) + r); y++)
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)); x <= Math.min(w - 1, Math.max(a[0], b[0]) + r); x++)
        if (segDist([x + 0.5, y + 0.5], a, b) <= r) f(y * w + x);
  }
}

/** Outline of the largest connected part, holes filled. */
export function outlineOf(mask: Uint8Array, w: number, h: number): Pt[] | null {
  // Pad by two pixels so that the outline always closes.
  const W = w + 4, H = h + 4;
  let f: Float32Array = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[(y + 2) * W + x + 2] = mask[y * w + x]!;
  f = boxBlur(f, W, H, 1);
  const loop = isoLoops(f, W, H).reduce<Pt[] | null>((a, l) => (!a || Math.abs(signedArea(l)) > Math.abs(signedArea(a)) ? l : a), null);
  if (!loop || Math.abs(signedArea(loop)) < 60) return null;
  // Pixel centres sit at +0.5.
  return simplifyRing(loop.map(([x, y]): Pt => [x - 1.5, y - 1.5]), Math.max(0.7, Math.max(w, h) / 1200));
}

/** Finds the tool inside a rough line drawn around it. Everything outside the line is background. */
export function traceLasso(px: Pixels, lasso: readonly Pt[], opt: SegmentOptions): Pt[] | null {
  const { width: w, height: h } = px, known = fillRing(lasso, w, h).map((v) => (v ? UNKNOWN : BACK));
  const mask = segment(px, known, opt), ring = mask && outlineOf(mask, w, h);
  return ring && Math.abs(signedArea(ring)) > 0.01 * Math.abs(signedArea([...lasso])) ? ring : null;
}

/**
 * Adds what lies under a brush stroke to the outline, or takes it away, and lets the change run on to the
 * nearest edge in the photo. Nothing further than a few brush widths away changes.
 */
export function touchUp(px: Pixels, outline: readonly Pt[], stroke: readonly Pt[], radius: number, add: boolean, opt: SegmentOptions): Pt[] | null {
  const { width: w, height: h } = px, now = fillRing(outline, w, h), known = now.slice(), from = add ? BACK : TOOL, to = add ? TOOL : BACK;
  along(stroke, radius * 2.2, w, h, (i) => { if (now[i] === from) known[i] = UNKNOWN; });
  along(stroke, radius, w, h, (i) => { known[i] = now[i] = to; });
  return outlineOf(segment(px, known, opt, now) ?? now, w, h);
}

export type TraceJob = { px: Pixels; opt: SegmentOptions } & ({ kind: 'lasso'; lasso: Pt[] } | { kind: 'brush'; outline: Pt[]; stroke: Pt[]; radius: number; add: boolean });
export const runTrace = (j: TraceJob): Pt[] | null =>
  (j.kind === 'lasso' ? traceLasso(j.px, j.lasso, j.opt) : touchUp(j.px, j.outline, j.stroke, j.radius, j.add, j.opt));

/** The part of the photo to look at: the given points with some surroundings, to learn the background from. */
export function traceArea(points: readonly Pt[], w: number, h: number): { x: number; y: number; w: number; h: number; k: number } {
  const b = bounds(points), m = Math.max(16, 0.06 * Math.max(b.x1 - b.x0, b.y1 - b.y0));
  const x = Math.max(0, Math.floor(b.x0 - m)), y = Math.max(0, Math.floor(b.y0 - m));
  const W = Math.min(w, Math.ceil(b.x1 + m)) - x, H = Math.min(h, Math.ceil(b.y1 + m)) - y;
  return { x, y, w: W, h: H, k: Math.min(1, 1400 / Math.max(W, H)) };
}

/** Marching squares at 0.5. Holes run the other way round than outlines. */
export function isoLoops(f: Float32Array, W: number, H: number): Pt[][] {
  const next = new Map<number, number>(), pos = new Map<number, Pt>();
  const L = (a: number, b: number) => (0.5 - a) / (b - a);
  const hEdge = (x: number, y: number) => 2 * (y * W + x), vEdge = (x: number, y: number) => 2 * (y * W + x) + 1;
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const a = f[y * W + x]!, b = f[y * W + x + 1]!, c = f[(y + 1) * W + x + 1]!, d = f[(y + 1) * W + x]!;
    const code = (a > 0.5 ? 1 : 0) | (b > 0.5 ? 2 : 0) | (c > 0.5 ? 4 : 0) | (d > 0.5 ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const T = hEdge(x, y), R = vEdge(x + 1, y), Bo = hEdge(x, y + 1), Le = vEdge(x, y);
    if ((a > 0.5) !== (b > 0.5)) pos.set(T, [x + L(a, b), y]);
    if ((b > 0.5) !== (c > 0.5)) pos.set(R, [x + 1, y + L(b, c)]);
    if ((d > 0.5) !== (c > 0.5)) pos.set(Bo, [x + L(d, c), y + 1]);
    if ((a > 0.5) !== (d > 0.5)) pos.set(Le, [x, y + L(a, d)]);
    const go = (p: number, q: number) => next.set(p, q);
    switch (code) {
      case 1: go(Le, T); break;
      case 2: go(T, R); break;
      case 3: go(Le, R); break;
      case 4: go(R, Bo); break;
      case 5: go(Le, T); go(R, Bo); break;
      case 6: go(T, Bo); break;
      case 7: go(Le, Bo); break;
      case 8: go(Bo, Le); break;
      case 9: go(Bo, T); break;
      case 10: go(T, R); go(Bo, Le); break;
      case 11: go(Bo, R); break;
      case 12: go(R, Le); break;
      case 13: go(R, T); break;
      case 14: go(T, Le); break;
    }
  }
  const loops: Pt[][] = [];
  while (next.size) {
    const start = next.keys().next().value!;
    const loop: Pt[] = [];
    let at: number | undefined = start;
    while (at !== undefined && next.has(at)) {
      loop.push(pos.get(at)!);
      const n: number = next.get(at)!;
      next.delete(at);
      at = n;
    }
    loops.push(loop);
  }
  return loops;
}
