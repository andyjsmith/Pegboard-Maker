import { describe, expect, it } from 'vitest';
import { apply, bounds, extentAt, findCrotch, gapsAt, hangRotation, photoToWall, signedArea, smoothRing, suggestBand, type Pt } from '../src/geometry';
import { BOARDS, hookInserts, hookPath, isSlot, type BoardId } from '../src/pegs';
import { parseLength, setUnit, shownStep, sizes, toShown } from '../src/units';
import { hammer, driver, strippers } from './helpers';

describe('pegs', () => {
  it('tilts into every round-hole preset, also in thinner boards', () => {
    for (const id of ['us14', 'us316'] as BoardId[]) {
      const b = BOARDS[id].board;
      for (const t of [3.2, 4.8, b.thickness]) expect(hookInserts({ ...b, thickness: t }), `${id} ${t}`).toBe(true);
    }
  });
  it('goes into Skådis slots', () => {
    const b = BOARDS.skadis.board;
    expect(isSlot(b)).toBe(true);
    expect(hookInserts(b)).toBe(true);
  });
  it('rejects a hook that really cannot go in', () => {
    const b = { ...BOARDS.us14.board, thickness: 25 };
    expect(hookInserts(b)).toBe(false);
    expect(Math.min(...hookPath(b).map((p) => p[0]))).toBeLessThan(-25);
  });
});

describe('geometry', () => {
  it('scales, keeps handedness and centres', () => {
    const px: Pt[] = [[100, 100], [300, 100], [300, 200], [100, 500]];
    const w = px.map((p) => apply(photoToWall(px, 0.5, 0, false), p));
    const b = bounds(w);
    expect(b.x1 - b.x0).toBeCloseTo(100); expect(b.y1 - b.y0).toBeCloseTo(200); expect(b.x0).toBeCloseTo(-50);
    expect(w[3]![1]).toBeCloseTo(-100); // bottom of the photo is the bottom on the wall
    expect(w[0]![0]).toBeCloseTo(-50);
  });
  it('hangs a sideways hammer head up', () => {
    const t = 0.6;
    const px = hammer.map(([x, y]): Pt => [x * Math.cos(t) - y * Math.sin(t), -(x * Math.sin(t) + y * Math.cos(t))]);
    const w = px.map((p) => apply(photoToWall(px, 1, hangRotation(px), false), p));
    const b = bounds(w);
    expect(b.y1 - b.y0).toBeGreaterThan(270);
    const wide = extentAt(w, b.y1 - 14)!;
    expect(wide[1] - wide[0]).toBeGreaterThan(90);
  });
  it('smoothing keeps the size', () => {
    expect(Math.abs(signedArea(smoothRing(hammer, 0.6))) / Math.abs(signedArea(hammer))).toBeCloseTo(1, 2);
  });
  it('grabs a hammer under the head and a screwdriver at its shoulder', () => {
    const h = suggestBand(hammer), d = suggestBand(driver);
    expect(h.bottom).toBeLessThan(110); expect(h.top).toBeGreaterThan(110);
    expect(d.bottom).toBeLessThan(8); expect(d.top).toBeGreaterThan(8);
  });
});

describe('handles', () => {
  it('finds the gap between two handles and the top of the V', () => {
    expect(gapsAt(strippers, 0)[0]![0]).toBeCloseTo(-30 + (110 / 155) * 30, 6);
    expect(gapsAt(strippers, 80)).toEqual([]);
    const y = findCrotch(strippers, 10)!;
    const g = gapsAt(strippers, y)[0]!;
    expect(g[1] - g[0]).toBeCloseTo(10, 0);
    for (const tool of [hammer, driver]) expect(findCrotch(tool, 10)).toBeNull();
  });
});

describe('units', () => {
  it('reads fractions the way they are measured', () => {
    for (const s of ['5 7/8', '5-7/8', '5  7 / 8', '5⅞', '5 ⅞', '5 7/8"', '5 7/8 in', '5.875', '5,875', '47/8']) expect(parseLength(s), s).toBe(5.875);
    expect([parseLength('7/8'), parseLength('½'), parseLength('.5'), parseLength('0')]).toEqual([0.875, 0.5, 0.5, 0]);
    for (const s of ['', '5 7', '5 7/', '5/0', '5 7/8/2', 'abc', '5.5 1/2']) expect(parseLength(s), s).toBeNaN();
  });
  it('shows sizes in inches without changing millimeters', () => {
    expect([toShown(0.8), shownStep(0.5), sizes([56, 74.4])]).toEqual([0.8, 0.5, '56 × 74 mm']);
    setUnit('in');
    try {
      expect([toShown(25.4), toShown(0.8), sizes([50.8, 25.4])]).toEqual([1, 0.0315, '2.00 × 1.00 in']);
      expect([1, 0.5, 0.2, 0.1, 0.05].map(shownStep)).toEqual([0.05, 0.02, 0.01, 0.005, 0.002]);
    } finally { setUnit('mm'); }
  });
});
