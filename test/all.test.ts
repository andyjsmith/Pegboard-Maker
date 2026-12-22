import Module, { type ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { apply, bounds, extentAt, findCrotch, gapsAt, hangRotation, photoToWall, signedArea, smoothRing, suggestBand, suggestGrab, type Pt } from '../src/geometry';
import { buildHolder, DEFAULTS, type Holder, type Params } from '../src/holder';
import { BOARDS, hookInserts, hookPath, isSlot, type BoardId } from '../src/pegs';
import { toSTL, type TriMesh } from '../src/stl';
import { autoTrace } from '../src/trace';
import { parseLength, setUnit, shownStep, sizes, toShown } from '../src/units';

type Pt3 = [number, number, number];
let wasm: ManifoldToplevel;
beforeAll(async () => { wasm = await Module(); wasm.setup(); });

// Wall coordinates, y up, mm.
const hammer: Pt[] = [[-14, -150], [14, -150], [12, -40], [9, 110], [55, 110], [55, 138], [-50, 138], [-50, 110], [-9, 110], [-12, -40]];
const driver: Pt[] = [[-3, -100], [3, -100], [3, 0], [14, 8], [15, 90], [-15, 90], [-14, 8], [-3, 0]];
const pliers: Pt[] = [[0, -70], [8, -40], [20, -10], [10, 0], [30, 90], [18, 92], [0, 10], [-18, 92], [-30, 90], [-10, 0], [-20, -10], [-8, -40]];

const params = (tool: Pt[], o: Partial<Params> = {}): Params => {
  const style = o.style ?? 'cradle';
  const s = style === 'hooks' ? { bottom: suggestGrab(tool).y, top: 0 } : suggestBand(tool, style === 'loop' ? 28 : 70);
  return { ...DEFAULTS, style, bandBottom: s.bottom, bandTop: s.top, board: BOARDS.us14.board, ...o };
};

/** Every directed edge must be matched by its reverse: closed, consistently oriented. */
function closed(m: TriMesh): boolean {
  const e = new Map<string, number>();
  const key = (i: number) => [0, 1, 2].map((k) => m.positions[i * 3 + k]).join();
  for (let t = 0; t < m.indices.length; t += 3) for (let j = 0; j < 3; j++) {
    const a = key(m.indices[t + j]!), b = key(m.indices[t + ((j + 1) % 3)]!);
    e.set(`${a}|${b}`, (e.get(`${a}|${b}`) ?? 0) + 1);
    e.set(`${b}|${a}`, (e.get(`${b}|${a}`) ?? 0) - 1);
  }
  return [...e.values()].every((v) => v === 0);
}
function volume(m: TriMesh): number {
  let v = 0;
  const p = (i: number) => [0, 1, 2].map((k) => m.positions[m.indices[i]! * 3 + k]!) as [number, number, number];
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [p(t), p(t + 1), p(t + 2)];
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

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

// Wire strippers hanging head up, handles parted: the V between them closes at y = 45.
const strippers: Pt[] = [[-22, 110], [-22, 60], [-50, -110], [-30, -110], [0, 45], [30, -110], [50, -110], [22, 60], [22, 110]];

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

  const solid = (m: TriMesh) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
  const sound = (h: Holder) => {
    expect(h.warnings).toEqual([]);
    expect(closed(h.body)).toBe(true); expect(closed(h.print)).toBe(true);
    expect(solid(h.body).status()).toBe('NoError');
    expect(solid(h.body).decompose().length).toBe(1);
  };
  /** Area facing down more steeply than 45 degrees that is not on the bed. The roofs of the small peg sockets (15 mm² each) bridge fine. */
  const overhang = (h: Holder) => {
    const m = h.body;
    let low = Infinity, sum = 0;
    for (let i = 1; i < m.positions.length; i += 3) low = Math.min(low, m.positions[i]!);
    const P = (i: number) => [0, 1, 2].map((j) => m.positions[m.indices[i]! * 3 + j]!) as [number, number, number];
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [P(t), P(t + 1), P(t + 2)];
      const u = b.map((v, i) => v - a[i]!), w = c.map((v, i) => v - a[i]!);
      const n: Pt3 = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
      const A = Math.hypot(...n) / 2;
      if (A > 0 && n[1] / (2 * A) < -0.75 && Math.min(a[1], b[1], c[1]) > low + 0.7) sum += A;
    }
    return sum;
  };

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

  it('makes the pegs shorter for a thinner board', () => {
    // Fused hooks reach behind the board, so the holder's deepest point follows the thickness.
    const deep = (thickness: number) => {
      const h = buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', mount: 'fused', board: { ...BOARDS.us14.board, thickness } }));
      let z = Infinity;
      for (let i = 2; i < h.body.positions.length; i += 3) z = Math.min(z, h.body.positions[i]!);
      return { z, h };
    };
    const thick = deep(6.35), thin = deep(4);
    expect(thin.z - thick.z).toBeCloseTo(6.35 - 4, 1);
    expect(thin.h.warnings.join(' ')).not.toMatch(/cannot be tilted/);
  });

  it('puts a peg as often as asked across a wide holder', () => {
    const p = (pegEvery: number) => buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', count: 6, pegEvery }));
    const xs = (h: Holder) => [...new Set(h.view.pegs.map(([x]) => Math.round(x * 100) / 100))].sort((a, b) => a - b);
    const auto = xs(p(0)), span = (auto[auto.length - 1]! - auto[0]!) / 25.4;
    expect(span).toBeGreaterThanOrEqual(6);
    const ag = auto.slice(1).map((x, i) => Math.round((x - auto[i]!) / 25.4));
    expect(Math.max(...ag)).toBeLessThanOrEqual(4); // automatic never leaves a long plate unsupported
    for (const every of [1, 2, 3, 4]) {
      const c = xs(p(every)), gaps = c.slice(1).map((x, i) => (x - c[i]!) / 25.4);
      expect(c[0]).toBeCloseTo(auto[0]!, 6); expect(c[c.length - 1]).toBeCloseTo(auto[auto.length - 1]!, 6);
      for (const g of gaps) { expect(g).toBeCloseTo(Math.round(g), 6); expect(Math.round(g)).toBeLessThanOrEqual(every); }
      if (every === 1) expect(c.length).toBe(Math.round(span) + 1);
    }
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

  it('repeats the tool as a rack', () => {
    for (const style of ['hooks', 'loop'] as const) {
      const one = buildHolder(wasm, driver, params(driver, { style, section: 'round' })), three = buildHolder(wasm, driver, params(driver, { style, section: 'round', count: 3 }));
      expect(closed(three.body)).toBe(true);
      expect(three.copies.length).toBe(3);
      expect(three.copies[1]! - three.copies[0]!).toBeGreaterThan(30);
      expect(solid(three.body).decompose().length).toBe(1);
      expect(three.volumeCm3).toBeGreaterThan(one.volumeCm3 * 1.5);
    }
  });

  it('adds raised lettering', () => {
    const label: Pt[][] = [[[0, 0], [3, 0], [3, 1], [0, 1]], [[0.4, 0.3], [0.4, 0.7], [2.6, 0.7], [2.6, 0.3]]];
    for (const o of [{ style: 'hooks' }, { style: 'loop', slot: true }, { style: 'loop', slot: false }] as Partial<Params>[]) {
      const tool = o.style === 'hooks' ? hammer : driver;
      const a = buildHolder(wasm, tool, params(tool, { ...o, section: 'round' })), b = buildHolder(wasm, tool, params(tool, { ...o, section: 'round', label }));
      sound(b);
      if (!o.slot) expect(b.volumeCm3).toBeGreaterThan(a.volumeCm3);
    }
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
});

describe('auto trace', () => {
  it('finds a tool on an unevenly lit, noisy background with a soft shadow', () => {
    const w = 400, h = 300, data = new Uint8ClampedArray(w * h * 4);
    let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 12;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const tool = (x >= 60 && x < 300 && y >= 130 && y < 160) || (x >= 280 && x < 330 && y >= 80 && y < 220);
      const shade = x >= 60 && x < 308 && y >= 160 && y < 168 ? 0.88 : 1;
      const bg = (170 + x * 0.15 - y * 0.1) * shade;
      const c = tool ? [60, 62, 70] : [bg, bg * 0.97, bg * 0.9];
      for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = c[k]! + rnd();
    }
    const o = autoTrace({ data, width: w, height: h }, { sensitivity: 0.5, shadow: 0.3 })!;
    const b = bounds(o);
    expect(Math.abs(b.x0 - 60)).toBeLessThan(1.5); expect(Math.abs(b.x1 - 330)).toBeLessThan(1.5);
    expect(Math.abs(b.y0 - 80)).toBeLessThan(1.5); expect(Math.abs(b.y1 - 220)).toBeLessThan(1.5);
    expect(Math.abs(Math.abs(signedArea(o)) / (220 * 30 + 50 * 140) - 1)).toBeLessThan(0.03);
    expect(o.length).toBeLessThan(80);
  });
  it('returns null on an empty photo', () => {
    expect(autoTrace({ data: new Uint8ClampedArray(200 * 200 * 4).fill(180), width: 200, height: 200 }, { sensitivity: 0.5, shadow: 0.3 })).toBeNull();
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
