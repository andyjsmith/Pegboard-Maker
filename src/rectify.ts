/** Straightens a photo taken at an angle, using something flat and rectangular of known size lying next to the tool. */
import { dist, solve, type Pt } from './geometry';

/** 3x3 projective map, row by row, last entry 1. */
export type Homography = [number, number, number, number, number, number, number, number, number];

/** How strongly a point is scaled: near 1 around the reference, towards 0 at the horizon. */
const depth = (h: Homography, [x, y]: Pt): number => h[6] * x + h[7] * y + h[8];
export function project(h: Homography, p: Pt): Pt {
  const w = depth(h, p);
  return [(h[0] * p[0] + h[1] * p[1] + h[2]) / w, (h[3] * p[0] + h[4] * p[1] + h[5]) / w];
}
/** The map that takes each of four points to its counterpart. */
export function homography(from: Pt[], to: Pt[]): Homography {
  const A: number[][] = [], b: number[] = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(u, v);
  });
  return [...solve(A, b), 1] as unknown as Homography;
}

/** Puts four corners in order around the shape, or returns null when they do not form a proper quadrilateral. */
export function orderCorners(c: Pt[]): Pt[] | null {
  if (c.length !== 4) return null;
  const mx = c.reduce((s, p) => s + p[0], 0) / 4, my = c.reduce((s, p) => s + p[1], 0) / 4;
  const q = [...c].sort((a, b) => Math.atan2(a[1] - my, a[0] - mx) - Math.atan2(b[1] - my, b[0] - mx));
  const size = Math.max(dist(q[0]!, q[2]!), dist(q[1]!, q[3]!)) ** 2;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!, d = q[(i + 2) % 4]!;
    if ((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]) < 0.01 * size) return null;
  }
  return q;
}

export interface Straightened {
  width: number;
  height: number;
  /** Photo pixels to straightened pixels, and back. */
  forward: Homography;
  back: Homography;
  /** A long side of the reference in the straightened photo. */
  line: [Pt, Pt];
}

/** Works out the straightened photo. `long` and `short` are the sides of the reference in millimeters. */
export function straighten(corners: Pt[], long: number, short: number, w: number, h: number, maxSize = 3000): Straightened | null {
  let q = orderCorners(corners);
  if (!q) return null;
  const side = (i: number) => dist(q![i]!, q![(i + 1) % 4]!);
  if (side(0) + side(2) < side(1) + side(3)) q = [q[1]!, q[2]!, q[3]!, q[0]!];
  // Keep the photo the way up it was: turn the reference as it lies in the photo.
  const [a, b, c, d] = q as [Pt, Pt, Pt, Pt];
  const t = Math.atan2(b[1] - a[1] + c[1] - d[1], b[0] - a[0] + c[0] - d[0]), C = Math.cos(t), S = Math.sin(t);
  const flat = ([[0, 0], [long, 0], [long, short], [0, short]] as Pt[]).map(([x, y]): Pt => [x * C - y * S, x * S + y * C]);
  const mm = homography(q, flat);
  const mid: Pt = [(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4], near = depth(mm, mid);

  // How much of the photo to show: all of it, except what runs off towards the horizon.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
    const p: Pt = [(w * i) / 40, (h * j) / 40];
    if (depth(mm, p) / near < 0.4) continue;
    const [x, y] = project(mm, p);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  let area = 0;
  q.forEach((p, i) => { const n = q![(i + 1) % 4]!; area += (p[0] * n[1] - n[0] * p[1]) / 2; });
  const k = Math.min(Math.sqrt(Math.abs(area) / (long * short)), maxSize / Math.max(x1 - x0, y1 - y0));
  const out = flat.map(([x, y]): Pt => [(x - x0) * k, (y - y0) * k]);
  return {
    width: Math.max(1, Math.round((x1 - x0) * k)), height: Math.max(1, Math.round((y1 - y0) * k)),
    forward: homography(q, out), back: homography(out, q), line: [out[0]!, out[1]!],
  };
}

interface Pixels { data: Uint8ClampedArray; width: number; height: number }

/** Redraws the photo straightened. Parts the photo does not cover get the average colour of its edge. */
export function warp(src: Pixels, s: Straightened): Uint8ClampedArray<ArrayBuffer> {
  const { data, width: w, height: h } = src, out = new Uint8ClampedArray(s.width * s.height * 4);
  const edge = [0, 0, 0];
  let n = 0;
  for (let x = 0; x < w; x += 4) for (const y of [0, h - 1]) { for (let c = 0; c < 3; c++) edge[c]! += data[(y * w + x) * 4 + c]!; n++; }
  for (let y = 0; y < h; y += 4) for (const x of [0, w - 1]) { for (let c = 0; c < 3; c++) edge[c]! += data[(y * w + x) * 4 + c]!; n++; }
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = s.back;
  let o = 0;
  for (let y = 0; y < s.height; y++) for (let x = 0; x < s.width; x++, o += 4) {
    const X = x + 0.5, Y = y + 0.5, d = m6 * X + m7 * Y + m8;
    const u = (m0 * X + m1 * Y + m2) / d - 0.5, v = (m3 * X + m4 * Y + m5) / d - 0.5;
    out[o + 3] = 255;
    if (!(d > 0 && u > -1 && v > -1 && u < w && v < h)) { for (let c = 0; c < 3; c++) out[o + c] = edge[c]! / n; continue; }
    const xa = Math.max(0, Math.floor(u)), ya = Math.max(0, Math.floor(v)), xb = Math.min(w - 1, xa + 1), yb = Math.min(h - 1, ya + 1);
    const fx = Math.max(0, u - xa), fy = Math.max(0, v - ya);
    const p = (ya * w + xa) * 4, q = (ya * w + xb) * 4, r = (yb * w + xa) * 4, t = (yb * w + xb) * 4;
    for (let c = 0; c < 3; c++) {
      out[o + c] = (data[p + c]! * (1 - fx) + data[q + c]! * fx) * (1 - fy) + (data[r + c]! * (1 - fx) + data[t + c]! * fx) * fy;
    }
  }
  return out;
}
