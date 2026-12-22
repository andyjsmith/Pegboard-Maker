import { describe, expect, it } from 'vitest';
import { bounds, signedArea, type Pt } from '../src/geometry';
import { buildHolder, type Holder } from '../src/holder';
import { BOARDS } from '../src/pegs';
import { toSTL, type TriMesh } from '../src/stl';
import { wasm, hammer, driver, pliers, strippers, params, closed, volume, solid, sound } from './helpers';

describe('holder', () => {
  const tools = { hammer, driver, pliers };
  for (const [name, tool] of Object.entries(tools)) for (const style of ['cradle', 'tray'] as const)
    for (const mount of ['separate', 'fused', 'flat'] as const) for (const board of ['us14', 'skadis'] as const) {
      it(`${name} ${style} ${mount} ${board}`, () => {
        const b = bounds(tool);
        const band = style === 'tray' ? { bandBottom: b.y0 - 12, bandTop: b.y1 + 12, magnets: 2 } : {};
        const h = buildHolder(wasm, tool, params(tool, { style, mount, board: BOARDS[board].board, ...band }));
        expect(h.warnings).toEqual([]);
        expect(closed(h.body)).toBe(true); expect(closed(h.pegs)).toBe(true); expect(closed(h.print)).toBe(true);
        expect(volume(h.print) / 1000).toBeCloseTo(h.volumeCm3, 1);
        expect(h.volumeCm3).toBeGreaterThan(3);
        expect(h.pegCount).toBe(mount === 'flat' ? 0 : h.view.pegs.length);
        if (mount !== 'flat') expect(h.pegCount).toBeGreaterThanOrEqual(2);
        let z = Infinity;
        for (let i = 2; i < h.print.positions.length; i += 3) z = Math.min(z, h.print.positions[i]!);
        expect(z).toBeCloseTo(0, 3);
      });
    }

  it('lets the tool slide in from above without touching, and then holds it', () => {
    for (const tool of Object.values(tools)) {
      const p = params(tool), h = buildHolder(wasm, tool, p);
      const body = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: h.body.positions, triVerts: h.body.indices }));
      const solid = new wasm.CrossSection([signedArea(tool) < 0 ? [...tool].reverse() : tool]).extrude(p.toolThickness).translate(0, 0, p.plate + p.clearance);
      for (const up of [0, 1, 5, 20, 60, 150, 300]) expect(body.intersect(solid.translate(0, up, 0)).volume()).toBeLessThan(0.01);
      expect(body.intersect(solid.translate(0, -4, 0)).volume()).toBeGreaterThan(1);
      expect(body.intersect(solid.translate(0, 0, 6)).volume()).toBeGreaterThan(1); // lips stop it tipping forward
    }
  });
  it('press-in pegs fit their sockets with room to spare', () => {
    const h = buildHolder(wasm, pliers, params(pliers));
    const M = (m: TriMesh) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
    expect(M(h.body).intersect(M(h.pegs)).volume()).toBeLessThan(0.01);
  });

  it('a cradle the tool goes into from the front hugs it', () => {
    const band = { bandBottom: 15, bandTop: 52, toolThickness: 20 }; // around the top of the V, like the photo
    const top = buildHolder(wasm, strippers, params(strippers, { style: 'cradle', ...band }));
    const front = buildHolder(wasm, strippers, params(strippers, { style: 'cradle', slide: 12, ...band }));
    sound(front);
    const w = (h: Holder) => { const b = bounds(h.view.walls.flat()); return b.x1 - b.x0; };
    expect(w(front)).toBeLessThan(w(top) - 15); // no room left for the spread handles to pass
    const body = solid(front.body), tool = solid(front.ghost);
    const hit = (yy: number, z: number) => body.intersect(tool.translate(0, yy, z)).volume();
    expect(hit(0, 0)).toBeLessThan(0.5);
    expect(hit(12.5, 0)).toBeLessThan(0.5); // lifted by the drop...
    expect(hit(12.5, 80)).toBeLessThan(0.5); // ...it comes out to the front
    expect(hit(0, 6)).toBeGreaterThan(3); // but not before: the lips hold it
    expect(hit(-6, 0)).toBeGreaterThan(3); // and it settles into the V of the walls
  });

  it('warns when the tool would fall through', () => {
    const h = buildHolder(wasm, hammer, params(hammer, { bandBottom: 40, bandTop: 80 }));
    expect(h.warnings.join()).toMatch(/Nothing holds/);
  });
  it('writes a valid binary STL', () => {
    const h = buildHolder(wasm, driver, params(driver)), s = toSTL(h.print);
    expect(s.byteLength).toBe(84 + 50 * (h.print.indices.length / 3));
    expect(new DataView(s).getUint32(80, true)).toBe(h.print.indices.length / 3);
  });
  it('keeps thin tray walls attached to the plate', () => {
    const pencil: Pt[] = [[-0.5, -90], [0.5, -90], [3.5, -72], [3.5, 90], [-3.5, 90], [-3.5, -72]];
    for (const wall of [1.2, 1.6, 3]) {
      const h = buildHolder(wasm, pencil, params(pencil, { style: 'tray', mount: 'flat', wall, magnets: 1, magnetDia: 4, bandBottom: -90.5, bandTop: -36.5 }));
      sound(h);
    }
  });
});
