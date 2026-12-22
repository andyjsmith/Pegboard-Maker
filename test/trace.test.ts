import { describe, expect, it } from 'vitest';
import { bounds, inside, signedArea, type Pt } from '../src/geometry';
import { gridCut } from '../src/maxflow';
import { fillRing, outlineOf, touchUp, traceArea, traceLasso } from '../src/trace';

const w = 400, h = 300, opt = { reach: 0.5, shadow: 0.5 };
const area = (o: Pt[]) => Math.abs(signedArea(o));
function photo(colour: (x: number, y: number) => number[], noise = 12) {
  const data = new Uint8ClampedArray(w * h * 4);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * noise;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = colour(x, y); for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = c[k]! + rnd(); }
  return { data, width: w, height: h };
}
const isHammer = (x: number, y: number) => (x >= 60 && x < 300 && y >= 130 && y < 160) || (x >= 280 && x < 330 && y >= 80 && y < 220);
const hammerArea = 220 * 30 + 50 * 140;
const lasso: Pt[] = [[40, 110], [255, 105], [262, 55], [350, 60], [355, 240], [260, 235], [250, 185], [42, 180]];
/** Pine boards: diagonal grain, a yellow seam, uneven light, and a tool in three colours with a soft shadow to its lower right. */
const shade = (x: number, y: number) => { for (let d = 1; d <= 10; d++) if (isHammer(x - d * 0.6, y - d)) return 0.6 + 0.04 * d; return 1; };
const bench = photo((x, y) => {
  if (isHammer(x, y)) return x < 170 ? [225, 175, 45] : x < 280 ? [40, 45, 105] : [75, 80, 88];
  const seam = Math.abs(x * 0.6 + y - 260) < 7, grain = 10 * Math.sin((x * 0.5 + y) / 4);
  const light = (0.8 + x * 0.0004) * shade(x, y);
  return (seam ? [226, 200, 130] : [222 + grain, 206 + grain, 184 + grain]).map((v) => v * light);
});

describe('min cut', () => {
  it('finds the cheapest labelling, checked against every possibility', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const step = [[1, 0], [0, 1], [1, 1], [-1, 1]] as const, W = 4, H = 3;
    for (let round = 0; round < 60; round++) {
      const f = (s: number) => Float32Array.from({ length: W * H }, () => Math.floor(rnd() * s));
      const asBack = f(12), asTool = f(12), edge = step.map(() => f(7));
      const start = Uint8Array.from({ length: W * H }, () => (rnd() < 0.8 ? 2 : rnd() < 0.5 ? 1 : 0));
      const cost = (l: ArrayLike<number>) => {
        let s = 0;
        for (let i = 0; i < W * H; i++) {
          if (start[i] === 2) s += l[i] ? asTool[i]! : asBack[i]!;
          step.forEach(([dx, dy], d) => { const x = (i % W) + dx, y = Math.floor(i / W) + dy; if (x >= 0 && x < W && y < H && l[i] !== l[y * W + x]) s += edge[d]![i]!; });
        }
        return s;
      };
      let best = Infinity;
      for (let m = 0; m < 1 << (W * H); m++) {
        const l = Array.from({ length: W * H }, (_, i) => (m >> i) & 1);
        if (l.every((v, i) => start[i] === 2 || start[i] === v)) best = Math.min(best, cost(l));
      }
      const label = start.slice();
      gridCut({ width: W, height: H, label, asBack, asTool, edge });
      expect(cost(label)).toBe(best);
    }
  });
});

describe('lasso', () => {
  it('finds a tool of several colours on wood grain, without its shadow', () => {
    for (const line of [lasso, [[35, 60], [365, 55], [370, 245], [35, 240]] as Pt[], [[20, 20], [380, 20], [380, 280], [20, 280]] as Pt[]]) {
      const o = traceLasso(bench, line, opt)!, b = bounds(o), mask = fillRing(o, w, h);
      for (const [v, want] of [[b.x0, 60], [b.x1, 330], [b.y0, 80], [b.y1, 220]] as const) expect(Math.abs(v - want)).toBeLessThan(2);
      let wrong = 0;
      mask.forEach((v, i) => { if (!!v !== isHammer(i % w, Math.floor(i / w))) wrong++; });
      expect(wrong / hammerArea).toBeLessThan(0.03);
      expect(o.length).toBeLessThan(120);
    }
  });
  it('finds nothing on an empty bench', () => {
    expect(traceLasso(photo(() => [180, 180, 180], 0), lasso, opt)).toBeNull();
  });
});

describe('touch-up brush', () => {
  const whole: Pt[] = [[60, 130], [280, 130], [280, 80], [330, 80], [330, 220], [280, 220], [280, 160], [60, 160]];
  it('adds a missing part up to its edge and leaves the rest alone', () => {
    const cut: Pt[] = [[100, 130], ...whole.slice(1, 7), [100, 160]]; // the end of the handle is missing
    const o = touchUp(bench, cut, [[72, 145], [100, 145]], 10, true, opt)!;
    expect(Math.abs(bounds(o).x0 - 60)).toBeLessThan(2);
    expect(Math.abs(area(o) / hammerArea - 1)).toBeLessThan(0.02);
  });
  it('takes away what does not belong, such as a shadow', () => {
    const fat: Pt[] = [[60, 130], ...whole.slice(1, 7), [200, 160], [200, 172], [120, 172], [120, 160], [60, 160]];
    const o = touchUp(bench, fat, [[125, 169], [195, 169]], 5, false, opt)!;
    expect(inside([160, 167], o)).toBe(false);
    expect(inside([160, 155], o)).toBe(true);
    expect(Math.abs(area(o) / hammerArea - 1)).toBeLessThan(0.02);
  });
});

it('outlines the largest part, to the edge of the picture', () => {
  const m = new Uint8Array(40 * 30);
  for (let y = 0; y < 30; y++) for (let x = 0; x < 20; x++) m[y * 40 + x] = x > 5 && x < 9 && y > 5 && y < 9 ? 0 : 1; // with a hole
  m[15 * 40 + 35] = 1;
  const o = outlineOf(m, 40, 30)!, b = bounds(o);
  expect([b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v) + 0)).toEqual([0, 0, 20, 30]);
  expect(area(o)).toBeGreaterThan(590);
  expect(outlineOf(new Uint8Array(1200), 40, 30)).toBeNull();
  expect(traceArea([[10, 10], [2010, 1010]], 2020, 1500)).toEqual({ x: 0, y: 0, w: 2020, h: 1130, k: 1400 / 2020 });
});
