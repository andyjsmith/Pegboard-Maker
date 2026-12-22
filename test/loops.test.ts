import { describe, expect, it } from 'vitest';
import { bounds, findCrotch, type Pt } from '../src/geometry';
import { buildHolder } from '../src/holder';
import { wasm, driver, pliers, strippers, params, solid, sound, overhang } from './helpers';

describe('loops and cups', () => {
  it('a loop holds each tool and prints without support', () => {
    for (const [name, tool] of Object.entries({ driver, pliers })) for (const slot of [true, false]) {
      const section = name === 'driver' ? 'round' as const : 'flat' as const;
      const p = params(tool, { style: 'loop', section, slot, toolThickness: 12 });
      if (name === 'pliers' && slot) { p.bandBottom = -5; p.bandTop = 20; }
      const h = buildHolder(wasm, tool, p), body = solid(h.body), ghost = solid(h.ghost);
      if (!(name === 'pliers' && slot)) sound(h);
      expect(body.intersect(ghost).volume()).toBeLessThan(0.5);
      for (const up of [1, 4, 10, 25]) expect(body.intersect(ghost.translate(0, up, 0)).volume(), `${name} ${slot} up ${up}`).toBeLessThan(0.5);
      if (!h.warnings.length) {
        expect(body.intersect(ghost.translate(0, -5, 0)).volume()).toBeGreaterThan(3);
        if (slot) expect(body.intersect(ghost.translate(0, p.bandTop - p.bandBottom + 2, 40)).volume()).toBeLessThan(0.5); // out to the front
        expect(body.intersect(ghost.translate(0, 0, 6)).volume()).toBeGreaterThan(3);
      }
      expect(overhang(h), `${name} ${slot}`).toBeLessThan(75);
    }
  });

  it('closes the loop into a cup when it reaches below the tool', () => {
    const b = bounds(driver), h = buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', slot: false, bandBottom: b.y0 - 10, bandTop: b.y0 + 40 }));
    sound(h);
    expect(solid(h.body).intersect(solid(h.ghost).translate(0, -4, 0)).volume()).toBeGreaterThan(3);
  });

  it('a grip and cup holds a pencil that would fall through a loop', () => {
    const pencil: Pt[] = [[-0.5, -90], [0.5, -90], [3.5, -72], [3.5, 90], [-3.5, 90], [-3.5, -72]];
    const b = bounds(pencil), top = b.y0 + 0.55 * (b.y1 - b.y0);
    const mk = (style: 'sleeve' | 'loop') => buildHolder(wasm, pencil, params(pencil, { style, section: 'round', slot: false, bandBottom: b.y0 - 12, bandTop: top }));
    const h = mk('sleeve'), tube = mk('loop');
    sound(h);
    const body = solid(h.body), ghost = solid(h.ghost);
    expect(body.intersect(ghost).volume()).toBeLessThan(0.5);
    for (const up of [1, 10, 60, 200]) expect(body.intersect(ghost.translate(0, up, 0)).volume()).toBeLessThan(0.5); // lifts straight out
    expect(body.intersect(ghost.translate(0, -3, 0)).volume()).toBeGreaterThan(1); // the cup carries it
    expect(body.intersect(ghost.translate(0, 0, 6)).volume()).toBeGreaterThan(3); // the grip stops it tipping forward
    expect(h.volumeCm3).toBeLessThan(tube.volumeCm3 * 0.8); // the middle is open
    expect(overhang(h)).toBeLessThan(75);
  });

  it('stands top-heavy wire strippers head down in a cup', () => {
    const down = strippers.map(([x, y]): Pt => [x, -y]);
    const b = bounds(down), head = -findCrotch(strippers, 10)!;
    const p = params(down, { style: 'loop', section: 'flat', slot: false, toolThickness: 20, bandBottom: b.y0 - 10, bandTop: Math.max(b.y0 + 25, head + 12) });
    const h = buildHolder(wasm, down, p);
    sound(h);
    const body = solid(h.body), tool = solid(h.ghost);
    const hit = (x: number, y: number, z: number) => body.intersect(tool.translate(x, y, z)).volume();
    expect(hit(0, 0, 0)).toBeLessThan(0.5);
    for (const up of [1, 20, 80, 300]) expect(hit(0, up, 0)).toBeLessThan(0.5); // lifts straight out
    expect(hit(0, -3, 0)).toBeGreaterThan(3); // stands on the floor of the cup
    expect(hit(0, 0, 6)).toBeGreaterThan(3); // cannot tip forward
    expect(hit(-6, 0, 0) + hit(6, 0, 0)).toBeGreaterThan(6); // or sideways
    expect(overhang(h)).toBeLessThan(75);
  });

  it('stays in front of the board however thick the wall is', () => {
    for (const style of ['loop', 'sleeve'] as const) for (const mount of ['separate', 'flat'] as const) {
      const b = bounds(driver);
      const h = buildHolder(wasm, driver, params(driver, { style, mount, section: 'round', wall: 9, plate: 4, ...(style === 'sleeve' ? { bandTop: b.y0 + 110 } : {}) }));
      expect(solid(h.body).boundingBox().min[2], `${style} ${mount}`).toBeGreaterThan(-0.001);
      if (mount === 'separate') expect(solid(h.body).intersect(solid(h.pegs)).volume()).toBeLessThan(0.01);
    }
  });
  it('leaves room for the corners of a square tool, also with a small gap', () => {
    const bar: Pt[] = [[-6, -80], [6, -80], [6, 80], [-6, 80]];
    for (const clearance of [0.1, 0.3, 0.8, 2]) {
      const h = buildHolder(wasm, bar, params(bar, { style: 'loop', section: 'flat', slot: false, toolThickness: 12, clearance, bandBottom: -90, bandTop: -40 }));
      expect(solid(h.body).intersect(solid(h.ghost)).volume(), String(clearance)).toBeLessThan(0.01);
    }
  });
});
