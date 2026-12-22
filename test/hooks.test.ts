import { describe, expect, it } from 'vitest';
import { bounds, findCrotch, type Pt } from '../src/geometry';
import { buildHolder, DEFAULTS } from '../src/holder';
import { wasm, hammer, strippers, params, solid, sound, overhang } from './helpers';

describe('hooks', () => {
  for (const seat of ['round', 'flat'] as const) it(`hooks carry a hammer (${seat})`, () => {
    for (const mount of ['separate', 'fused'] as const) {
      const p = params(hammer, { style: 'hooks', seat, mount, toolThickness: 25 }), h = buildHolder(wasm, hammer, p);
      sound(h);
      const body = solid(h.body), tool = solid(h.ghost);
      const hit = (x: number, y: number, z: number) => body.intersect(tool.translate(x, y, z)).volume();
      if (seat === 'flat') expect(hit(0, 0.1, 0)).toBeLessThan(0.5);
      expect(hit(0, p.lipHeight + 0.5, 0)).toBeLessThan(seat === 'round' ? 900 : 0.5); // a square ghost cannot sit in a round seat
      expect(hit(0, p.lipHeight + 0.5, 60)).toBeLessThan(0.01); // comes straight out to the front
      expect(hit(0, -3, 0)).toBeGreaterThan(10); // and is carried
      expect(hit(0, 0.2, 8)).toBeGreaterThan(10); // the lip stops it sliding off
      if (mount === 'separate') expect(overhang(h)).toBeLessThan(75);
      expect(h.volumeCm3).toBeLessThan(90);
    }
  });

  it('levels the hooks below an uneven outline', () => {
    const uneven = hammer.map(([x, y]): Pt => [x, x === 55 && y === 110 ? 108 : y]);
    const heights = (level: boolean) => {
      const h = buildHolder(wasm, uneven, params(uneven, { style: 'hooks', seat: 'flat', toolThickness: 25, level }));
      sound(h);
      const b = bounds(h.view.walls.flat()), body = solid(h.body), z = DEFAULTS.plate + 12;
      const top = (x0: number, x1: number) => body.intersect(wasm.Manifold.cube([x1 - x0, 400, 4]).translate(x0, -200, z)).boundingBox().max[1];
      return { l: top(b.x0 - 1, b.x0 + 10), r: top(b.x1 - 10, b.x1 + 1), h, body };
    };
    const off = heights(false), on = heights(true);
    expect(Math.abs(off.l - off.r)).toBeGreaterThan(0.5);
    expect(Math.abs(off.h.hookStep)).toBeCloseTo(Math.abs(off.l - off.r), 1);
    expect(on.l).toBeCloseTo(on.r, 4);
    expect(on.l).toBeCloseTo(Math.min(off.l, off.r), 4);
    expect(on.body.intersect(solid(on.h.ghost).translate(0, 0.1, 0)).volume()).toBeLessThan(0.5);
  });

  it('hangs wire strippers on one hook between the handles', () => {
    const y = findCrotch(strippers, DEFAULTS.armWidth + 2 * DEFAULTS.clearance + 2)!;
    for (const mount of ['separate', 'fused'] as const) {
      const p = params(strippers, { style: 'hooks', hookAt: 'inside', mount, toolThickness: 20, bandBottom: y - 3 });
      const h = buildHolder(wasm, strippers, p);
      sound(h);
      const body = solid(h.body), tool = solid(h.ghost);
      const hit = (x: number, yy: number, z: number) => body.intersect(tool.translate(x, yy, z)).volume();
      expect(hit(0, 0.1, 0)).toBeLessThan(0.5); // rests in the V without cutting into it
      expect(hit(0, p.lipHeight + 0.5, 60)).toBeLessThan(0.01); // lifts off and out to the front
      expect(hit(0, -3, 0)).toBeGreaterThan(3); // carried by the crotch
      expect(hit(0, 0.2, 8)).toBeGreaterThan(10); // the lip stops it sliding off
      expect(hit(-4, 0.2, 0) + hit(4, 0.2, 0)).toBeGreaterThan(5); // and from swinging sideways
      if (mount === 'separate') expect(overhang(h)).toBeLessThan(75);
      expect(h.copies.length).toBe(1);
    }
    expect(() => buildHolder(wasm, strippers, params(strippers, { style: 'hooks', hookAt: 'inside', bandBottom: 80 }))).toThrow(/no gap/);
  });

  it('side guards stop top-heavy strippers tipping off the middle hook', () => {
    const y = findCrotch(strippers, DEFAULTS.armWidth + 2 * DEFAULTS.clearance + 2)!;
    const mk = (hookAt: 'inside' | 'guarded') => buildHolder(wasm, strippers, params(strippers, { style: 'hooks', hookAt, toolThickness: 20, bandBottom: y - 3 }));
    const g = mk('guarded'), bare = mk('inside');
    sound(g);
    expect(g.view.walls.length).toBeGreaterThanOrEqual(3);
    const body = solid(g.body), tool = solid(g.ghost), seat = solid(g.ghost).boundingBox();
    expect(body.intersect(tool).volume()).toBeLessThan(0.5);
    expect(body.intersect(tool.translate(0, DEFAULTS.lipHeight + 0.5, 60)).volume()).toBeLessThan(0.01); // still lifts off to the front
    // The V rests on the hook's two top corners (14 mm apart, where the V is that wide). A top-heavy
    // tool tips over one of them: the bare hook lets it, a guard stops it.
    const seatY = 45 - 7 * (155 / 30);
    const tipped = (deg: number) => { const px = deg < 0 ? 7 : -7; return tool.translate(-px, -seatY, 0).rotate(0, 0, deg).translate(px, seatY, 0); };
    for (const deg of [-8, 8]) {
      expect(solid(bare.body).intersect(tipped(deg)).volume(), `bare ${deg}`).toBeLessThan(1);
      expect(body.intersect(tipped(deg)).volume(), `guarded ${deg}`).toBeGreaterThan(20);
    }
    expect(overhang(g)).toBeLessThan(75);
    expect(seat.min[1]).toBeLessThan(0);
  });
});
