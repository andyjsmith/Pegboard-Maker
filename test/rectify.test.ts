import { describe, expect, it } from 'vitest';
import { dist, type Pt } from '../src/geometry';
import { homography, orderCorners, project, straighten, warp } from '../src/rectify';

/** A camera looking at the bench (mm) from an angle. */
const camera = homography([[0, 0], [400, 0], [400, 300], [0, 300]], [[260, 180], [1390, 120], [1580, 1080], [90, 950]]);
const card: Pt[] = [[40, 30], [125.6, 30], [125.6, 83.98], [40, 83.98]];

describe('straightening', () => {
  it('orders corners however they were clicked, and rejects bad ones', () => {
    const sq: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    for (const order of [[0, 1, 2, 3], [2, 0, 3, 1], [3, 1, 0, 2]]) expect(orderCorners(order.map((i) => sq[i]!))).toEqual(sq);
    expect(orderCorners(sq.slice(0, 3))).toBeNull();
    expect(orderCorners([[0, 0], [10, 0], [5, 0], [0, 10]])).toBeNull();
    expect(orderCorners([[0, 0], [10, 0], [3, 3], [0, 10]])).toBeNull(); // dented
  });
  it('recovers true lengths anywhere in a tilted photo', () => {
    const s = straighten(card.map((p) => project(camera, p)), 85.6, 53.98, 1600, 1200)!;
    const k = 85.6 / dist(...s.line);
    const len = (a: Pt, b: Pt) => dist(project(s.forward, project(camera, a)), project(s.forward, project(camera, b))) * k;
    expect(len([20, 200], [370, 200])).toBeCloseTo(350, 3);
    expect(len([300, 20], [300, 280])).toBeCloseTo(260, 3);
    expect(len([50, 50], [350, 250])).toBeCloseTo(Math.hypot(300, 200), 3);
    // Without straightening the same photo is far off.
    const raw = 85.6 / dist(project(camera, card[0]!), project(camera, card[1]!));
    expect(Math.abs(dist(project(camera, [20, 200]), project(camera, [370, 200])) * raw - 350)).toBeGreaterThan(15);
    expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(3000);
  });
  it('does not mirror or turn the photo, and leaves a straight one alone', () => {
    const upright: Pt[] = [[100, 400], [140, 400], [140, 463.4], [100, 463.4]]; // card standing on its short side
    const s = straighten(upright, 85.6, 54, 800, 600)!;
    for (const p of [[0, 0], [800, 0], [300, 500]] as Pt[]) {
      const q = project(s.forward, p), b = project(s.back, q);
      expect(dist(b, p)).toBeLessThan(1e-6);
      expect(dist(q, p)).toBeLessThan(6);
    }
  });
  it('redraws the pixels in the right place', () => {
    const w = 400, h = 300, data = new Uint8ClampedArray(w * h * 4).fill(200);
    const quad = homography([[0, 0], [100, 0], [100, 60], [0, 60]], [[120, 90], [300, 100], [330, 220], [90, 200]]);
    const back = homography([[120, 90], [300, 100], [330, 220], [90, 200]], [[0, 0], [100, 0], [100, 60], [0, 60]]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [u, v] = project(back, [x + 0.5, y + 0.5]);
      if (u >= 0 && u < 50 && v >= 0 && v < 60) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3); // left half is dark
    }
    const s = straighten([[0, 0], [100, 0], [100, 60], [0, 60]].map((p) => project(quad, p as Pt)), 100, 60, w, h)!;
    const out = warp({ data, width: w, height: h }, s), k = dist(...s.line) / 100, o = s.line[0];
    const e: Pt = [(s.line[1][0] - o[0]) / (100 * k), (s.line[1][1] - o[1]) / (100 * k)];
    const at = (u: number, v: number) => out[(Math.floor(o[1] + (u * e[1] + v * e[0]) * k) * s.width + Math.floor(o[0] + (u * e[0] - v * e[1]) * k)) * 4]!;
    expect([at(10, 10), at(45, 55), at(25, 30)]).toEqual([0, 0, 0]);
    expect([at(55, 10), at(90, 50), at(75, 30)]).toEqual([200, 200, 200]);
  });
});
