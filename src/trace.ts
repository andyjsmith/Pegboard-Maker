/** Finds the tool in a photo: models the (possibly unevenly lit) background, then outlines what differs from it. */
import { simplifyRing, signedArea, type Pt } from './geometry';

export interface TraceOptions {
  /** 0..1, higher picks up fainter parts of the tool. */
  sensitivity: number;
  /** 0..1, higher ignores darker shadows. */
  shadow: number;
}
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

function toLab(px: Pixels): Float32Array {
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const n = px.width * px.height, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = lin[px.data[i * 4]!]!, g = lin[px.data[i * 4 + 1]!]!, b = lin[px.data[i * 4 + 2]!]!;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    out[i * 3] = 116 * y - 16; out[i * 3 + 1] = 500 * (x - y); out[i * 3 + 2] = 200 * (y - z);
  }
  return out;
}

function solve(A: number[][], b: number[]): number[] {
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

const basis = (u: number, v: number): number[] => [1, u, v, u * u, u * v, v * v];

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

/** Returns the outline in the coordinates of `px`, or null when nothing stands out. */
export function autoTrace(px: Pixels, opt: TraceOptions): Pt[] | null {
  const { width: w, height: h } = px, n = w * h;
  if (w < 16 || h < 16) return null;
  const lab = toLab(px);

  // Background: a smooth surface per channel, fitted to the frame's edge and robust to things crossing it.
  const m = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  const ring: number[] = [];
  const stride = Math.max(1, Math.floor((2 * (w + h) * m) / 5000));
  let c = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((x < m || y < m || x >= w - m || y >= h - m) && c++ % stride === 0) ring.push(y * w + x);
  }
  const uv = (i: number): number[] => basis((i % w) / w - 0.5, Math.floor(i / w) / h - 0.5);
  const B = ring.map(uv);
  const med = [0, 1, 2].map((ch) => ring.map((i) => lab[i * 3 + ch]!).sort((a, b) => a - b)[ring.length >> 1]!);
  let weight = ring.map((i) => 1 / (1 + (Math.hypot(...[0, 1, 2].map((ch) => lab[i * 3 + ch]! - med[ch]!)) / 12) ** 4));
  let coef: number[][] = [];
  let sigma = 1;
  for (let it = 0; it < 6; it++) {
    coef = [0, 1, 2].map((ch) => {
      const A = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i === j ? 1e-3 : 0)));
      const b = new Array<number>(6).fill(0);
      B.forEach((q, s) => {
        for (let i = 0; i < 6; i++) {
          b[i]! += weight[s]! * q[i]! * lab[ring[s]! * 3 + ch]!;
          for (let j = 0; j < 6; j++) A[i]![j]! += weight[s]! * q[i]! * q[j]!;
        }
      });
      return solve(A, b);
    });
    const res = ring.map((i, s) => Math.hypot(...coef.map((k, ch) => lab[i * 3 + ch]! - k.reduce((a, v, j) => a + v * B[s]![j]!, 0))));
    sigma = Math.max(0.8, [...res].sort((a, b) => a - b)[res.length >> 1]!);
    weight = res.map((r) => 1 / (1 + (r / (3 * sigma)) ** 4));
  }

  // Distance from the background. Plain darkening without a colour change counts as shadow up to a limit.
  let d: Float32Array = new Float32Array(n);
  const slack = opt.shadow * 40;
  for (let i = 0; i < n; i++) {
    const q = uv(i);
    const e = coef.map((k, ch) => lab[i * 3 + ch]! - k.reduce((a, v, j) => a + v * q[j]!, 0));
    const dL = e[0]! < 0 ? Math.min(0, e[0]! + slack) : e[0]!;
    d[i] = Math.min(60, Math.hypot(dL, e[1]! * 1.3, e[2]! * 1.3));
  }
  d = boxBlur(d, w, h, 1);

  // Otsu's threshold, nudged by the sensitivity slider and kept above the background's own texture.
  const hist = new Float64Array(121);
  for (const v of d) hist[Math.round(v * 2)]!++;
  let sumAll = 0;
  hist.forEach((v, i) => { sumAll += v * i; });
  let wB = 0, sB = 0, bestVar = -1, th = 10;
  for (let i = 0; i < 121; i++) {
    wB += hist[i]!; sB += hist[i]! * i;
    if (!wB || wB === n) continue;
    const v = wB * (n - wB) * (sB / wB - (sumAll - sB) / (n - wB)) ** 2;
    if (v > bestVar) { bestVar = v; th = i / 2; }
  }
  th = Math.max(Math.min(th, 22) * 2 ** (1 - 2 * opt.sensitivity), sigma * 1.5, 2.5);

  // Close small gaps, then drop specks.
  let mask: Float32Array = Float32Array.from(d, (v) => (v > th ? 1 : 0));
  const R = Math.max(1, Math.round(Math.max(w, h) / 250)), full = (2 * R + 1) ** 2;
  const dilate = (a: Float32Array, r: number) => boxBlur(a, w, h, r).map((v) => (v > 0.5 / full ? 1 : 0));
  const erode = (a: Float32Array, r: number) => boxBlur(a, w, h, r).map((v) => (v > 1 - 0.5 / full ? 1 : 0));
  mask = erode(dilate(mask, R), R);
  mask = dilate(erode(mask, 1), 1); // small radius, so that pointed tips survive

  // Keep the biggest blob and fill its holes.
  const flood = (seed: number, want: number, label: Int32Array, id: number): number => {
    const st = [seed]; label[seed] = id; let size = 0;
    while (st.length) {
      const i = st.pop()!; size++;
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < n && !label[j] && mask[j] === want) { label[j] = id; st.push(j); }
      }
    }
    return size;
  };
  const lbl = new Int32Array(n);
  let id = 0, best = 0, bestId = 0;
  for (let i = 0; i < n; i++) if (mask[i] && !lbl[i]) { const s = flood(i, 1, lbl, ++id); if (s > best) { best = s; bestId = id; } }
  if (best < n * 0.002 || best > n * 0.97) return null;
  // Pad by one pixel so that the outline always closes.
  const W = w + 2, H = h + 2;
  let padded: Float32Array = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) padded[(y + 1) * W + x + 1] = lbl[y * w + x] === bestId ? 1 : 0;
  const outside = new Uint8Array(W * H), st = [0];
  outside[0] = 1;
  while (st.length) {
    const i = st.pop()!, x = i % W;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) {
      if (j >= 0 && j < W * H && !outside[j] && !padded[j]) { outside[j] = 1; st.push(j); }
    }
  }
  padded = Float32Array.from(outside, (o) => (o ? 0 : 1));
  const field = boxBlur(padded, W, H, 1);
  for (let x = 0; x < W; x++) field[x] = field[(H - 1) * W + x] = 0;
  for (let y = 0; y < H; y++) field[y * W] = field[y * W + W - 1] = 0;

  const loop = isoLoops(field, W, H).reduce<Pt[] | null>((a, l) => (!a || Math.abs(signedArea(l)) > Math.abs(signedArea(a)) ? l : a), null);
  if (!loop) return null;
  // Padding shifts by 1; pixel centres sit at +0.5.
  return simplifyRing(loop.map(([x, y]): Pt => [x - 0.5, y - 0.5]), Math.max(0.7, Math.max(w, h) / 900));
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
