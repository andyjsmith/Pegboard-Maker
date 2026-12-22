/**
 * Separates the tool from whatever it lies on (GrabCut). Learns the colours of both, then finds the outline
 * that best agrees with those colours while running along real edges in the photo.
 */
import { gridCut } from './maxflow';

export interface Pixels { data: Uint8ClampedArray; width: number; height: number }
export interface SegmentOptions {
  /** 0..1, higher counts more doubtful pixels as part of the tool. */
  reach: number;
  /** 0..1, higher accepts darker shadows as background. */
  shadow: number;
}
/** What is known about each pixel beforehand. */
export const BACK = 0, TOOL = 1, UNKNOWN = 2;

/** CIELAB with 16 added to L: a shadow then scales all three numbers by the same factor. */
export function toLab(px: Pixels): Float32Array {
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const n = px.width * px.height, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = lin[px.data[i * 4]!]!, g = lin[px.data[i * 4 + 1]!]!, b = lin[px.data[i * 4 + 2]!]!;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    out[i * 3] = 116 * y; out[i * 3 + 1] = 500 * (x - y); out[i * 3 + 2] = 200 * (y - z);
  }
  return out;
}

/** Backgrounds get more clouds, so that a seam or a stain does not blur into the rest. */
const CLOUDS = 6, BACK_CLOUDS = 12;
/** A mix of colour clouds: per cloud its log weight, mean, and the triangular factor that whitens it. */
type Mix = Float64Array; // clouds x 10
/** With `common` 0, a rare colour counts as much as a common one. */
function learn(lab: Float32Array, ids: Int32Array, K = CLOUDS, common = 1): Mix {
  const n = ids.length, mean = new Float64Array(K * 3), own = new Uint8Array(n);
  // Start from colours that are far apart, then settle (k-means).
  const far = new Float64Array(n).fill(Infinity);
  let pick = ids[n >> 1]!;
  for (let k = 0; k < K; k++) {
    for (let c = 0; c < 3; c++) mean[k * 3 + c] = lab[pick * 3 + c]!;
    let sum = 0;
    for (let s = 0; s < n; s++) {
      const i = ids[s]! * 3, d = (lab[i]! - mean[k * 3]!) ** 2 + (lab[i + 1]! - mean[k * 3 + 1]!) ** 2 + (lab[i + 2]! - mean[k * 3 + 2]!) ** 2;
      if (d < far[s]!) far[s] = d;
      sum += far[s]!;
    }
    let r = sum * 0.5;
    for (let s = 0; s < n; s++) { r -= far[s]!; if (r <= 0) { pick = ids[s]!; break; } }
  }
  const stat = new Float64Array(K * 10);
  for (let it = 0; it < 8; it++) {
    stat.fill(0);
    for (let s = 0; s < n; s++) {
      const i = ids[s]! * 3, a = lab[i]!, b = lab[i + 1]!, c = lab[i + 2]!;
      let bd = Infinity, bk = 0;
      for (let k = 0; k < K; k++) {
        const d = (a - mean[k * 3]!) ** 2 + (b - mean[k * 3 + 1]!) ** 2 + (c - mean[k * 3 + 2]!) ** 2;
        if (d < bd) { bd = d; bk = k; }
      }
      own[s] = bk;
      const o = bk * 10;
      stat[o]!++; stat[o + 1]! += a; stat[o + 2]! += b; stat[o + 3]! += c;
      stat[o + 4]! += a * a; stat[o + 5]! += a * b; stat[o + 6]! += a * c; stat[o + 7]! += b * b; stat[o + 8]! += b * c; stat[o + 9]! += c * c;
    }
    for (let k = 0; k < K; k++) if (stat[k * 10]) for (let c = 0; c < 3; c++) mean[k * 3 + c] = stat[k * 10 + 1 + c]! / stat[k * 10]!;
  }
  const mix = new Float64Array(K * 10);
  for (let k = 0; k < K; k++) {
    const o = k * 10, m = stat[o]!;
    if (m < 4) { mix[o] = -Infinity; continue; }
    const [x, y, z] = [stat[o + 1]! / m, stat[o + 2]! / m, stat[o + 3]! / m], soft = 2.5; // camera noise; keeps flat colours from being too picky
    const xx = stat[o + 4]! / m - x * x + soft, xy = stat[o + 5]! / m - x * y, xz = stat[o + 6]! / m - x * z;
    const yy = stat[o + 7]! / m - y * y + soft, yz = stat[o + 8]! / m - y * z, zz = stat[o + 9]! / m - z * z + soft;
    const a = Math.sqrt(xx), b = xy / a, c = xz / a, d = Math.sqrt(yy - b * b), e = (yz - b * c) / d, f = Math.sqrt(Math.max(1e-6, zz - c * c - e * e));
    mix.set([common * Math.log(m / n) - Math.log(a * d * f), x, y, z, 1 / a, b, 1 / d, c, e, 1 / f], o);
  }
  return mix;
}
/** How badly a colour fits a mix (negative log likelihood). */
function misfit(m: Mix, a: number, b: number, c: number): number {
  let best = Infinity;
  for (let o = 0; o < m.length; o += 10) {
    if (m[o] === -Infinity) continue;
    const u = (a - m[o + 1]!) * m[o + 4]!, v = (b - m[o + 2]! - m[o + 5]! * u) * m[o + 6]!, w = (c - m[o + 3]! - m[o + 7]! * u - m[o + 8]! * v) * m[o + 9]!;
    const d = 0.5 * (u * u + v * v + w * w) - m[o]!;
    if (d < best) best = d;
  }
  return best;
}
/** Same for the background, which may also be in shadow. */
function backMisfit(m: Mix, a: number, b: number, c: number, shadow: number): number {
  let best = misfit(m, a, b, c);
  // Brightening by t undoes a shadow that lets through 1/t^3 of the light.
  for (let t = 1.06, top = 1 + 2 * shadow; t <= top; t *= 1.06) best = Math.min(best, misfit(m, a * t, b * t, c * t) + 1 + 2 * (t - 1));
  return best;
}

/** Cost of an outline between neighbours: low where the colour changes. */
function edges(lab: Float32Array, w: number, h: number, strength: number): Float32Array[] {
  const step = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const, out = step.map(() => new Float32Array(w * h));
  let sum = 0, n = 0;
  step.forEach(([dx, dy], d) => {
    const e = out[d]!;
    for (let y = 0; y < h - dy; y++) for (let x = dx < 0 ? 1 : 0; x < w - Math.max(0, dx); x++) {
      const i = y * w + x, p = i * 3, q = (i + dy * w + dx) * 3;
      const v = (lab[p]! - lab[q]!) ** 2 + (lab[p + 1]! - lab[q + 1]!) ** 2 + (lab[p + 2]! - lab[q + 2]!) ** 2;
      e[i] = v; sum += v; n++;
    }
  });
  const beta = 1 / Math.max(0.5, (2 * sum) / Math.max(1, n));
  out.forEach((e, d) => { const s = d > 1 ? strength / Math.SQRT2 : strength; for (let i = 0; i < e.length; i++) e[i] = s * (0.04 + 0.96 * Math.exp(-beta * e[i]!)); });
  return out;
}

function shrink(px: Pixels, w: number, h: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor((x * px.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * px.width) / w));
    const y0 = Math.floor((y * px.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * px.height) / h));
    let r = 0, g = 0, b = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const p = (j * px.width + i) * 4; r += px.data[p]!; g += px.data[p + 1]!; b += px.data[p + 2]!; }
    const n = (x1 - x0) * (y1 - y0), o = (y * w + x) * 4;
    data[o] = r / n; data[o + 1] = g / n; data[o + 2] = b / n; data[o + 3] = 255;
  }
  return { data, width: w, height: h };
}
const pickIds = (n: number, want: (i: number) => boolean, most = 20_000): Int32Array => {
  const all: number[] = [];
  for (let i = 0; i < n; i++) if (want(i)) all.push(i);
  const every = Math.max(1, all.length / most);
  return Int32Array.from({ length: Math.floor(all.length / every) }, (_, i) => all[Math.floor(i * every)]!);
};

const COARSE = 420;
/**
 * Works out the UNKNOWN pixels of `known`. Returns 1 for the tool and 0 for the rest, or null when
 * one of the two is missing. `start` is an earlier answer to learn the colours from.
 */
export function segment(px: Pixels, known: Uint8Array, opt: SegmentOptions, start?: Uint8Array): Uint8Array | null {
  const { width: W, height: H } = px, k = Math.min(1, COARSE / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const small = k < 1 ? shrink(px, w, h) : px, lab = toLab(small), n = w * h;
  const down = (m: Uint8Array) => Uint8Array.from({ length: n }, (_, i) => m[Math.min(H - 1, Math.floor((((i / w) | 0) + 0.5) / k)) * W + Math.min(W - 1, Math.floor(((i % w) + 0.5) / k))]!);
  const hint = down(known);
  const bias = (opt.reach - 0.5) * 4;

  const outside = pickIds(n, (i) => hint[i] === BACK);
  if (outside.length < 30) return null;
  // How far each pixel is from anything seen outside the lasso, however rare there, and how far those pixels themselves go.
  const seen = learn(lab, outside, BACK_CLOUDS, 0), odd = new Float32Array(n);
  for (let i = 0; i < n; i++) odd[i] = backMisfit(seen, lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, opt.shadow);
  const limit = Float32Array.from(outside, (i) => odd[i]!).sort()[Math.floor(outside.length * 0.95)]! + 1.5;
  let back: Mix, tool: Mix, all: Mix;
  // The first guess at the tool: whatever looks unlike the surroundings.
  let label = start ? down(start) : Uint8Array.from(hint, (v, i) => (v === TOOL || (v === UNKNOWN && odd[i]! > limit) ? 1 : 0));
  const costs = (l: Float32Array, m: number, only: Uint8Array) => {
    const asBack = new Float32Array(m), asTool = new Float32Array(m);
    for (let i = 0; i < m; i++) if (only[i] === UNKNOWN) {
      const a = l[i * 3]!, b = l[i * 3 + 1]!, c = l[i * 3 + 2]!;
      asBack[i] = Math.min(60, backMisfit(back, a, b, c, opt.shadow)) + bias; asTool[i] = Math.min(60, misfit(tool, a, b, c), misfit(all, a, b, c) + 2);
    }
    return { asBack, asTool };
  };
  const edge = edges(lab, w, h, 12);
  for (let it = 0; it < (start ? 1 : 5); it++) {
    const inside = pickIds(n, (i) => label[i] === 1);
    if (inside.length < 30) return null;
    // Neither side may learn from the other's mistakes. Something odd that was taken for background must not
    // teach us what background is, nor a shadow that was taken for tool what the tool is.
    // Grey metal can pass for a shadow, though, so colours seen anywhere in the tool still count, for a little less.
    back = learn(lab, pickIds(n, (i) => label[i] === 0 && (hint[i] === BACK || odd[i]! <= limit)), BACK_CLOUDS);
    const clear = inside.filter((i) => hint[i] === TOOL || odd[i]! > limit);
    all = learn(lab, inside);
    tool = learn(lab, clear.length > inside.length * 0.4 ? clear : inside);
    const next = hint.slice();
    gridCut({ width: w, height: h, label: next, ...costs(lab, n, hint), edge });
    let moved = 0;
    for (let i = 0; i < n; i++) if (next[i] !== label[i]) moved++;
    label = next;
    if (moved < n * 0.0005) break;
  }
  if (k === 1) return label;

  // Same again at full size, but only near the outline.
  const N = W * H, r = 2, near = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = label[y * w + x];
    look: for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) if (label[j * w + i] !== v) { near[y * w + x] = 1; break look; }
  }
  const fine = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, s = Math.min(h - 1, Math.floor(y * k)) * w + Math.min(w - 1, Math.floor(x * k));
    fine[i] = known[i] !== UNKNOWN ? known[i]! : near[s] ? UNKNOWN : label[s]!;
  }
  const big = toLab(px), c = costs(big, N, fine);
  gridCut({ width: W, height: H, label: fine, ...c, edge: edges(big, W, H, 12) });
  return fine;
}
