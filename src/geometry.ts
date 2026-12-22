/** Pure 2D helpers. No DOM, no WASM. */
export type Pt = [number, number];
export interface Box2 { x0: number; y0: number; x1: number; y1: number }

export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function signedArea(p: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export const ccw = (p: Pt[]): Pt[] => (signedArea(p) < 0 ? [...p].reverse() : p);

export function bounds(p: readonly Pt[]): Box2 {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of p) {
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
  }
  return b;
}

export function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function inside(p: Pt, poly: readonly Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

export function edgeDist(p: Pt, poly: readonly Pt[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, segDist(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}

export function selfIntersects(p: readonly Pt[]): boolean {
  const o = (a: Pt, b: Pt, c: Pt) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const n = p.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = p[i]!, b = p[i + 1]!, c = p[j]!, d = p[(j + 1) % n]!;
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** Ramer-Douglas-Peucker for a closed ring. */
export function simplifyRing(p: Pt[], eps: number): Pt[] {
  if (p.length < 5) return p;
  let far = 0;
  for (let i = 1; i < p.length; i++) if (dist(p[0]!, p[i]!) > dist(p[0]!, p[far]!)) far = i;
  const ring = [...p, p[0]!];
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[far] = keep[ring.length - 1] = 1;
  const stack: Pt[] = [[0, far], [far, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, bd = eps;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(ring[i]!, ring[a]!, ring[b]!);
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return ring.filter((_, i) => keep[i] && i < ring.length - 1);
}

/** Even resampling followed by a Gaussian along the outline: rounds off jitter and hard corners. */
export function smoothRing(p: Pt[], sigma: number): Pt[] {
  if (sigma <= 0 || p.length < 3) return p;
  let len = 0;
  for (let i = 0; i < p.length; i++) len += dist(p[i]!, p[(i + 1) % p.length]!);
  const n = clamp(Math.round(len / Math.max(0.5, sigma / 2)), 24, 700);
  const step = len / n;
  const pts: Pt[] = [];
  let seg = 0, at = 0;
  for (let k = 0; k < n; k++) {
    const want = k * step;
    for (;;) {
      const L = dist(p[seg]!, p[(seg + 1) % p.length]!);
      if (want <= at + L || seg === p.length - 1) {
        const t = L ? Math.min(1, (want - at) / L) : 0, a = p[seg]!, b = p[(seg + 1) % p.length]!;
        pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        break;
      }
      at += L; seg++;
    }
  }
  const r = Math.min(Math.ceil((3 * sigma) / step), n >> 1);
  const w: number[] = [];
  for (let i = -r; i <= r; i++) w.push(Math.exp(-((i * step) ** 2) / (2 * sigma * sigma)));
  const W = w.reduce((a, b) => a + b, 0);
  return pts.map((_, i) => {
    let x = 0, y = 0;
    for (let j = -r; j <= r; j++) {
      const q = pts[(i + j + n) % n]!, g = w[j + r]!;
      x += q[0] * g; y += q[1] * g;
    }
    return [x / W, y / W] as Pt;
  });
}

/** 2D affine: x' = a x + c y + e, y' = b x + d y + f */
export type Affine = [number, number, number, number, number, number];
export const apply = (m: Affine, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

/** Photo pixels (y down) to wall millimetres (y up), centred on the outline's bounding box. */
export function photoToWall(px: Pt[], mmPerPx: number, rotDeg: number, mirror: boolean): Affine {
  const t = (rotDeg * Math.PI) / 180, c = Math.cos(t) * mmPerPx, s = Math.sin(t) * mmPerPx;
  const f = mirror ? -1 : 1;
  const m: Affine = [c * f, s * f, s, -c, 0, 0];
  const b = bounds(px.map((p) => apply(m, p)));
  m[4] = -(b.x0 + b.x1) / 2;
  m[5] = -(b.y0 + b.y1) / 2;
  return m;
}

/** Rotation (degrees, for photoToWall) that hangs the tool upright with its heavier end on top. */
export function hangRotation(px: Pt[]): number {
  const p = ccw(px.map(([x, y]) => [x, -y] as Pt));
  // Area moments of the polygon, so point density does not matter.
  let A = 0, cx = 0, cy = 0, xx = 0, yy = 0, xy = 0;
  const o = p[0]!;
  for (let i = 0; i < p.length; i++) {
    const x1 = p[i]![0] - o[0], y1 = p[i]![1] - o[1];
    const q = p[(i + 1) % p.length]!, x2 = q[0] - o[0], y2 = q[1] - o[1];
    const k = x1 * y2 - x2 * y1;
    A += k / 2; cx += ((x1 + x2) * k) / 6; cy += ((y1 + y2) * k) / 6;
    xx += ((x1 * x1 + x1 * x2 + x2 * x2) * k) / 12;
    yy += ((y1 * y1 + y1 * y2 + y2 * y2) * k) / 12;
    xy += ((x1 * y2 + 2 * x1 * y1 + 2 * x2 * y2 + x2 * y1) * k) / 24;
  }
  cx /= A; cy /= A;
  xx = xx / A - cx * cx; yy = yy / A - cy * cy; xy = xy / A - cx * cy;
  const axis = (0.5 * Math.atan2(2 * xy, xx - yy) * 180) / Math.PI;
  let rot = 90 - axis;
  const b = bounds(px.map((q) => apply(photoToWall(px, 1, rot, false), q)));
  const m = photoToWall(px, 1, rot, false);
  const centroid = apply(m, [cx + o[0], -(cy + o[1])]);
  if (centroid[1] < (b.y0 + b.y1) / 2) rot += 180;
  return normDeg(Math.round(rot * 2) / 2);
}

export const normDeg = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

/** Left/right extent of the outline at height y, or null when y misses it. */
export function extentAt(p: readonly Pt[], y: number): Pt | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    if (a[1] > y === b[1] > y) continue;
    const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    lo = Math.min(lo, x); hi = Math.max(hi, x);
  }
  return lo < hi ? [lo, hi] : null;
}

/**
 * Best slice of the tool to grab when it drops in from above: the one where the
 * outline widens the most, so the tool's own shoulder rests on the holder.
 */
export function suggestBand(p: readonly Pt[], maxHeight = 70): { bottom: number; top: number } {
  const b = bounds(p), H = b.y1 - b.y0, h = clamp(H * 0.3, Math.min(25, maxHeight), maxHeight);
  const N = 120, w: number[] = [];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= N; i++) {
    const e = extentAt(p, b.y0 + (H * (i + 0.01)) / (N + 0.02));
    if (e) { lo = Math.min(lo, e[0]); hi = Math.max(hi, e[1]); }
    w.push(hi > lo ? hi - lo : 0);
  }
  const at = (y: number) => (y < b.y0 ? 0 : w[clamp(Math.round(((y - b.y0) / H) * N), 0, N)]!);
  let best = -Infinity, y0 = b.y0 - 5;
  for (let y = b.y0 - 5; y <= b.y1 - Math.min(h, H) * 0.6; y += H / N) {
    const gain = at(y + h * 0.75) - at(y);
    // On a tie prefer the higher slice: the tool hangs instead of balancing.
    if (gain >= best + 0.5 || (gain > best - 0.5 && y > y0 && gain > 0)) { best = Math.max(best, gain); y0 = y; }
  }
  return { bottom: y0, top: Math.min(y0 + h, b.y1) };
}

/** Where two hooks can carry the tool: just below the spot where it widens most on both sides. */
export function suggestGrab(p: readonly Pt[], below = 25): { y: number; ledge: number } {
  const b = bounds(p), H = b.y1 - b.y0, N = 160;
  const ext = Array.from({ length: N + 1 }, (_, i) => extentAt(p, b.y0 + (H * (i + 0.01)) / (N + 0.02)));
  const idx = (y: number) => clamp(Math.round(((y - b.y0) / H) * N), 0, N);
  const span = (i: number, j: number): Pt => {
    let lo = Infinity, hi = -Infinity;
    for (let k = i; k <= j; k++) { const e = ext[k]; if (e) { lo = Math.min(lo, e[0]); hi = Math.max(hi, e[1]); } }
    return [lo, hi];
  };
  let best = { y: b.y0 + H * 0.6, ledge: 0 }, score = 0;
  for (let y = b.y0 + H * 0.15; y < b.y1 - 4; y += H / N) {
    const neck = span(idx(y - below), idx(y)), above = span(idx(y), idx(y + 6));
    const ledge = Math.min(neck[0] - above[0], above[1] - neck[1]);
    const s = Math.min(ledge, 20) + (y - b.y0) / H; // higher is steadier
    if (ledge > 1 && s > score) { score = s; best = { y, ledge }; }
  }
  return best;
}

/** Open stretches between parts of the outline at height y, left to right (e.g. between two handles). */
export function gapsAt(p: readonly Pt[], y: number): Pt[] {
  const xs: number[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    if (a[1] > y === b[1] > y) continue;
    xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
  }
  xs.sort((u, v) => u - v);
  const out: Pt[] = [];
  for (let i = 1; i + 1 < xs.length; i += 2) if (xs[i + 1]! - xs[i]! > 1e-6) out.push([xs[i]!, xs[i + 1]!]);
  return out;
}

/**
 * Top of the V between two handles that open downwards, like pliers hanging head up:
 * the highest point where that gap is still at least minGap wide. null without such a V.
 */
export function findCrotch(p: readonly Pt[], minGap: number): number | null {
  const b = bounds(p), H = b.y1 - b.y0, step = H / 300;
  const widest = (gs: Pt[]) => gs.reduce<Pt | null>((w, g) => (!w || g[1] - g[0] > w[1] - w[0] ? g : w), null);
  let y = b.y0 + step, g = widest(gapsAt(p, y));
  // The handles must part at the bottom end of the tool.
  for (; !g && y < b.y0 + 0.1 * H; y += step) g = widest(gapsAt(p, y));
  if (!g) return null;
  let top: number | null = null;
  for (; y < b.y1; y += step) {
    const prev: Pt = g;
    const next = widest(gapsAt(p, y).filter((q) => q[0] < prev[1] && q[1] > prev[0]));
    if (!next) break;
    g = next;
    if (g[1] - g[0] >= minGap) top = y;
  }
  // A short notch at the bottom is not a pair of handles.
  return top !== null && top - b.y0 > 0.25 * H ? top : null;
}

/** Solves a small system of linear equations. */
export function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    [M[c], M[p]] = [M[p]!, M[c]!];
    const d = M[c]![c]! || 1e-9;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const q = M[r]![c]! / d;
      for (let j = c; j <= n; j++) M[r]![j]! -= q * M[c]![j]!;
    }
  }
  return M.map((r, i) => r[n]! / (r[i]! || 1e-9));
}

/** Greatest distance between any two points: what a ruler held along the tool would read. */
export function longest(p: readonly Pt[]): number {
  let d = 0;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) d = Math.max(d, dist(p[i]!, p[j]!));
  return d;
}
