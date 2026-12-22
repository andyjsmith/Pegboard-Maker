/**
 * Builds the printable holder.
 * Wall frame: x right, y up, z out of the wall. Plate back (board front face) at z = 0.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { bounds, ccw, clamp, edgeDist, extentAt, gapsAt, inside, selfIntersects, type Box2, type Pt } from './geometry';
import { hookInserts, hookPath, isSlot, pegRadius, plateAbove, studPath, type Board } from './pegs';
import { mergeMeshes, type TriMesh } from './stl';
import { sizes } from './units';

export type Style = 'hooks' | 'loop' | 'sleeve' | 'cradle' | 'tray';
/** Styles that reach out from the wall and print standing up. */
export const reachesOut = (s: Style): boolean => s === 'hooks' || s === 'loop' || s === 'sleeve';
export type Mount = 'separate' | 'fused' | 'flat';

export interface Params {
  style: Style;
  /** Thickest part of the tool that sits in the holder. */
  toolThickness: number;
  clearance: number;
  wall: number;
  plate: number;
  /** How far the front lips overlap the tool. */
  lip: number;
  /** Cradle: how far the tool drops into place after going in from the front. 0: it comes down from above. */
  slide: number;
  /** Wall height of the open tray. */
  rim: number;
  contour: boolean;
  /** Loop, cradle, tray: lower edge of the holder. Hooks: the height at which they grab. */
  bandBottom: number;
  bandTop: number;
  /** Cross-section of the tool where the loop holds it. */
  section: 'round' | 'flat';
  /** Loop: opening at the front that the shaft slips through. */
  slot: boolean;
  /** Hooks: shape of the rest. */
  seat: 'round' | 'flat';
  /** Hooks: either side of the handle, or one hook between two handles (pliers), optionally with guards beside them. */
  hookAt: 'outside' | 'inside' | 'guarded';
  /** Hooks: put both at the same height, even if the outline says otherwise. */
  level: boolean;
  armWidth: number;
  lipHeight: number;
  /** Same tool several times in a row. */
  count: number;
  spacing: number;
  /** Text outlines, 1 unit tall, y up, starting at the origin. */
  label: Pt[][] | null;
  mount: Mount;
  board: Board;
  /** Most board holes from one peg to the next across the holder; 0 picks automatically. */
  pegEvery: number;
  /** Extra room per side around press-in pegs. */
  pegFit: number;
  magnets: number;
  magnetDia: number;
  magnetDepth: number;
}

export interface Holder {
  /** As mounted on the wall. */
  body: TriMesh;
  pegs: TriMesh;
  /** Laid out on the print bed, z = 0 at the bottom. */
  print: TriMesh;
  printSize: [number, number, number];
  volumeCm3: number;
  /** 2D outlines for the design view. */
  view: { plate: Pt[][]; walls: Pt[][]; lips: Pt[][]; pegs: Pt[]; magnets: Pt[] };
  /** The tool as it sits in the holder, and where its copies go. */
  ghost: TriMesh;
  copies: number[];
  pegCount: number;
  upright: boolean;
  /** Hooks: how much higher the outline is above the right hook than above the left one. */
  hookStep: number;
  warnings: string[];
}

const FRONT = 1.6; // solid thickness of lips and front wall
const ROUND = 2.2; // edge radius of the hooks
const STEP = 0.4; // slope step under the lips, about two print layers

/** The rounded hook arm takes a moment to compute, so the last one is kept. */
let armCache: { key: string; arm: Manifold } | null = null;

export function buildHolder(wasm: ManifoldToplevel, toolIn: Pt[], p: Params): Holder {
  const { CrossSection, Manifold } = wasm;
  const arena: { delete(): void }[] = [];
  const k = <T extends { delete(): void }>(o: T): T => (arena.push(o), o);
  const rect = (b: Box2) => k(k(CrossSection.square([b.x1 - b.x0, b.y1 - b.y0])).translate(b.x0, b.y0));
  const rounded = (b: Box2, r: number) => {
    const q = Math.min(r, (b.x1 - b.x0) / 2 - 0.1, (b.y1 - b.y0) / 2 - 0.1);
    return k(rect({ x0: b.x0 + q, y0: b.y0 + q, x1: b.x1 - q, y1: b.y1 - q }).offset(q, 'Round', 2, 48));
  };
  const slab = (c: CrossSection, z0: number, z1: number) => k(k(c.extrude(z1 - z0)).translate(0, 0, z0));
  const mesh = (m: Manifold): TriMesh => {
    const g = m.getMesh(), n = g.numProp, count = g.vertProperties.length / n;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) positions[i * 3 + j] = g.vertProperties[i * n + j]!;
    return { positions, indices: new Uint32Array(g.triVerts) };
  };

  try {
    const warnings: string[] = [];
    if (selfIntersects(toolIn)) warnings.push('The outline crosses itself. Go back to Trace and untangle it, or part of the tool may be ignored.');
    const tool2 = k(new CrossSection(ccw(toolIn)));
    const tb = bounds(toolIn);
    const b = p.board, r = pegRadius(b), withPegs = p.mount !== 'flat';
    const plateT = p.mount === 'separate' ? Math.max(p.plate, 4) : p.plate;
    const tenonLow = 8;
    if (withPegs && !hookInserts(b)) warnings.push('With these hole sizes the hooks cannot be tilted into the board. Check the hole size and board thickness.');

    let hookStep = 0;
    /** Puts pegs on the board's grid and grows the plate until they fit. */
    const pegGrid = (x0: number, x1: number, yLow: number, yTop: number) => {
      if (!withPegs) return { cols: [] as number[], rows: [] as number[], box: { x0, x1, y0: yLow, y1: yTop } };
      const mx = r + 3, top = plateAbove(b), bottom = tenonLow + 1.5, cx = (x0 + x1) / 2;
      const gapsX = Math.max(0, Math.floor((x1 - x0 - 2 * mx) / b.pitch + 1e-6)), half = (gapsX * b.pitch) / 2;
      let cols = gapsX ? [cx - half, cx + half] : [cx];
      // Automatic: pegs at both ends, and at least every fourth hole on wide holders so the plate cannot sag.
      const every = p.pegEvery >= 1 ? Math.round(p.pegEvery) : gapsX > 5 ? 4 : gapsX;
      if (gapsX > every) {
        // Spread the pegs as evenly as the holes allow, never further apart than asked.
        const n = Math.ceil(gapsX / every);
        cols = Array.from({ length: n + 1 }, (_, i) => cx - half + Math.round((i * gapsX) / n) * b.pitch);
      }
      const gapsY = Math.max(1, Math.floor((yTop - yLow - top - bottom) / b.pitch + 1e-6));
      const rows = [yTop - top, yTop - top - gapsY * b.pitch];
      return {
        cols, rows,
        box: { x0: Math.min(x0, cols[0]! - mx), x1: Math.max(x1, cols[cols.length - 1]! + mx), y0: Math.min(yLow, rows[1]! - bottom), y1: yTop },
      };
    };

    // A tool that drops in from above needs everything below it to pass through as well,
    // so the cavity is the outline swept upwards.
    const sweep = (c: CrossSection, dy: number): CrossSection => {
      const quads: Pt[][] = [];
      for (const ring of c.toPolygons() as Pt[][]) {
        quads.push(ring);
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]!;
          if (Math.abs(a[0] - b[0]) > 1e-6) quads.push(ccw([a, b, [b[0], b[1] + dy], [a[0], a[1] + dy]]));
        });
      }
      return k(k(new CrossSection(quads)).simplify(0.02));
    };
    const out3 = reachesOut(p.style) ? reaching() : flat();
    let { body } = out3;
    const { cols, rows, upright } = out3;

    // ---------- flat styles: the outline, extruded out of the wall ----------
    function flat() {
      const open = p.style === 'tray';
      const grown = k(k(tool2.offset(p.clearance, 'Round', 2, 32)).simplify(0.03));

      const fromFront = !open && p.slide > 0;
      const cavity = open ? grown : sweep(grown, fromFront ? p.slide : tb.y1 - tb.y0 + 400);
      // Going in from the front, the tool passes the lips this far up.
      const entry = fromFront ? k(grown.translate(0, p.slide)) : null;

      const cb = grown.bounds();
      const y0 = Math.max(Math.min(p.bandBottom, p.bandTop - 8), cb.min[1] - p.wall);
      const y1 = Math.max(y0 + 8, Math.min(p.bandTop, open ? cb.max[1] + p.wall : tb.y1));
      const strip = rect({ x0: -2000, x1: 2000, y0, y1 });
      const inBand = k(cavity.intersect(strip));
      if (inBand.isEmpty()) throw new Error('The holder does not touch the tool. Move the band over it.');
      const ib = inBand.bounds();
      const band: Box2 = { x0: ib.min[0] - p.wall, x1: ib.max[0] + p.wall, y0, y1 };
      const { cols, rows, box: plateBox } = pegGrid(band.x0, band.x1, y0, y1);

      // Fused hooks cannot lie on the bed, so those print standing up. Then the body has to reach
      // down to the bed everywhere.
      const upright = p.mount === 'fused';
      const foot = upright ? plateBox.y0 : y0;
      let solid = p.contour ? k(k(cavity.offset(p.wall, 'Round', 2, 48)).intersect(strip)) : rounded(band, 4);
      if (upright) solid = k(sweep(solid, -(y1 - foot)).intersect(rect({ x0: -2000, x1: 2000, y0: foot, y1 })));

      let plate2 = k((upright ? rect(plateBox) : rounded(plateBox, 4)).add(solid));
      if (open && p.contour && rows.length && rows.every((y) => y > y0 && y < y1)) {
        // Only the outline plus a crossbar per row of pegs, to save plastic.
        const bars = rows.map((y) => rounded({ x0: plateBox.x0, x1: plateBox.x1, y0: y - tenonLow - 3, y1: y + plateAbove(b) }, 3));
        plate2 = k(CrossSection.union([solid, ...bars]));
      }
      // Layers, back to front.
      const depth = open ? p.rim : p.toolThickness + 2 * p.clearance;
      const zWall = plateT + depth;
      const walls2 = k(solid.subtract(cavity));
      if (walls2.isEmpty()) throw new Error('No walls left. Increase the wall thickness or move the band.');
      const layers: Manifold[] = [slab(plate2, 0, plateT), slab(walls2, plateT, zWall)];
      let front: CrossSection | null = null;
      if (open) {
        // Round off the rim.
        for (let i = 1; i <= 3; i++) layers.push(slab(k(walls2.offset(-[0.15, 0.4, 0.85][i - 1]!, 'Round', 2, 16)), zWall + (i - 1) * 0.3, zWall + i * 0.3));
      } else {
        const steps = Math.max(1, Math.round(p.lip / STEP));
        // Sloped underside: each step reaches a little further in, so no support is needed.
        for (let i = 1; i <= steps; i++) {
          let hole = k(cavity.offset((-p.lip * i) / steps, 'Round', 2, 32));
          if (entry) hole = k(hole.add(entry));
          front = k(solid.subtract(hole));
          const z0 = zWall + ((i - 1) * p.lip) / steps;
          layers.push(slab(front, z0, i === steps ? zWall + p.lip + FRONT : z0 + p.lip / steps));
        }
      }
      // Would the tool fall straight through?
      // A steep V settles further before its sides close up on the walls, so allow for that.
      const dropped = k(tool2.translate(0, -(6 * p.clearance + 2.5)));
      if (k(dropped.intersect(walls2)).area() < 2) {
        warnings.push('Nothing holds the tool up here. Move the band to where the tool gets wider, or down past its lower end.');
      }
      if (entry && front && k(front.intersect(tool2)).area() < 20) {
        warnings.push('The lips barely cover the tool after this short a drop, so it could tip out. Make the drop longer.');
      }
      if (open && p.magnets === 0) warnings.push('An open tray does not keep the tool from tipping out. Add magnets, or pick the cradle.');
      const thick = p.toolThickness, z0 = plateT + p.clearance;
      return {
        body: k(Manifold.union(layers)), cols, rows, upright, copies: [0],
        ghost: slab(tool2, z0, z0 + thick), y0, y1,
        view: { plate: plate2.toPolygons() as Pt[][], walls: walls2.toPolygons() as Pt[][], lips: front ? (front.toPolygons() as Pt[][]) : [] },
      };
    }

    // ---------- styles that reach out from the wall ----------
    function reaching() {
      return p.style === 'hooks' ? hooks() : loop();
    }
    /** Widest reach of the tool between two heights. */
    function reach(lo: number, hi: number): Pt | null {
      let a = Infinity, c = -Infinity;
      const n = Math.max(2, Math.ceil((hi - lo) / 0.75));
      for (let i = 0; i <= n; i++) {
        const e = extentAt(toolIn, lo + ((hi - lo) * i) / n);
        if (e) { a = Math.min(a, e[0]); c = Math.max(c, e[1]); }
      }
      return a < c ? [a, c] : null;
    }
    /** Convex solid through a list of horizontal sections: [height, points in (x, z)]. */
    function loft(sections: [number, Pt[]][]): Manifold {
      return k(Manifold.hull(sections.flatMap(([y, ps]) => ps.map(([x, z]): [number, number, number] => [x, y, z]))));
    }
    function roundRect(cx: number, cz: number, hw: number, hd: number, rc: number, n = 10): Pt[] {
      const q = Math.max(0.01, Math.min(rc, hw, hd)), ps: Pt[] = [];
      for (const [sx, sz, a0] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) {
        for (let i = 0; i <= n; i++) {
          const a = ((a0 + i / n) * Math.PI) / 2;
          ps.push([cx + sx * (hw - q) + q * Math.cos(a), cz + sz * (hd - q) + q * Math.sin(a)]);
        }
      }
      return ps;
    }
    /** Back plate with rounded corners and front edge. */
    function plateSolid(bx: Box2): Manifold {
      const cx = (bx.x0 + bx.x1) / 2, cy = (bx.y0 + bx.y1) / 2, e = 1.8, pts: [number, number, number][] = [];
      const ring = (z: number, d: number) => { for (const [x, y] of roundRect(cx, cy, (bx.x1 - bx.x0) / 2 - d, (bx.y1 - bx.y0) / 2 - d, 4 - d)) pts.push([x, y, z]); };
      ring(0, 0);
      for (let i = 0; i <= 5; i++) { const a = (i * Math.PI) / 10; ring(plateT - e + e * Math.sin(a), e - e * Math.cos(a)); }
      return k(Manifold.hull(pts));
    }
    function copiesAt(width: number): number[] {
      const n = Math.max(1, Math.round(p.count)), s = p.spacing > 0 ? p.spacing : Math.ceil(width + 3);
      return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * s);
    }
    /** Label as a prism, scaled to fit the given area. */
    function label(cx: number, cy: number, w: number, h: number, z0: number, z1: number): Manifold | null {
      if (!p.label?.length) return null;
      const t = bounds(p.label.flat()), size = Math.min(8, h / (t.y1 - t.y0), w / (t.x1 - t.x0));
      if (size * (t.y1 - t.y0) < 2.8) { warnings.push('The label does not fit. Shorten it or make the holder bigger.'); return null; }
      const c = k(new CrossSection(p.label.map((g) => g.map(([x, y]): Pt => [cx + (x - (t.x0 + t.x1) / 2) * size, cy + (y - (t.y0 + t.y1) / 2) * size]))));
      return slab(c, z0, z1);
    }
    function frontOf(m: Manifold[]): Pt[][] {
      return k(k(Manifold.union(m)).project()).toPolygons() as Pt[][];
    }

    function hooks() {
      // Between the handles: one hook up into the V, like a pliers hanger. Its rest is flat, the V is not round.
      const inside = p.hookAt !== 'outside', seatKind = inside ? 'flat' : p.seat;
      const c = p.clearance, T = p.toolThickness + 2 * c, t = Math.max(5, p.wall + 2);
      let aw = p.armWidth;
      const R = T / 2, lip = seatKind === 'round' ? Math.min(p.lipHeight, R) : p.lipHeight;
      const z1 = plateT + T, zf = z1 + t; // front of the rest, front of the lip
      const drop = t * 0.8 + (zf - plateT); // the 45 degree underside needs this much height, then no support
      const grab = clamp(p.bandBottom, tb.y0 + 2, tb.y1 - 2);
      // Each arm rises until it touches the tool above it.
      const seatOver = (x0: number, x1: number): number | null => {
        const over = k(tool2.intersect(rect({ x0, x1, y0: grab, y1: tb.y1 + 1 })));
        return over.area() < 1 ? null : over.bounds().min[1];
      };
      /** Left edge and height of each arm. */
      let at: Pt[];
      let L = 0, N = 0;
      if (inside) {
        const g = gapsAt(toolIn, grab).reduce<Pt | null>((w, q) => (!w || q[1] - q[0] > w[1] - w[0] ? q : w), null);
        if (!g || g[1] - g[0] - 2 * c < 4) throw new Error('There is no gap between the handles at the yellow line. Drag it down between them.');
        aw = Math.min(aw, g[1] - g[0] - 2 * c);
        const x = (g[0] + g[1]) / 2 - aw / 2, s = seatOver(x, x + aw);
        if (s === null) warnings.push('Nothing rests on the hook here. Drag the yellow line up into the V between the handles.');
        at = [[x, s ?? grab]];
        hookStep = 0;
        if (p.label) warnings.push('A single hook has no room for a label.');
      } else {
        const neck = reach(Math.max(tb.y0, grab - drop * 0.8 - lip), grab);
        if (!neck) throw new Error('The hooks do not touch the tool. Move the yellow line over it.');
        L = neck[0] - c; N = neck[1] + c;
        const sl = seatOver(L - aw, L), sr = seatOver(N, N + aw);
        if (sl === null && sr === null) warnings.push('Nothing rests on the hooks here. Move the yellow line to just below a wider part of the tool.');
        else if (sl === null || sr === null) warnings.push('Only one hook carries the tool here, so it will hang crooked. Try another height.');
        const seats: Pt = [sl ?? sr ?? grab, sr ?? sl ?? grab], step = seats[1] - seats[0];
        hookStep = step;
        if (p.level) {
          // The lower of the two, so that neither hook cuts into the tool.
          seats[0] = seats[1] = Math.min(...seats);
          if (Math.abs(step) > 3) warnings.push(`The outline is ${sizes([Math.abs(step)], 1)} higher above one hook than above the other, so the tool may lean. Check the angle, or turn off Level hooks.`);
        }
        if (N - L > 120) warnings.push('The gap between the hooks is very wide. Move the yellow line to a narrower part of the tool.');
        at = [[L - aw, seats[0]], [N, seats[1]]];
      }
      const seatYs = at.map(([, y]) => y), armXs = at.map(([x]) => x);

      // Side view of an arm, seat at y = 0: [z, y].
      const key = JSON.stringify([plateT, T, t, lip, aw, seatKind]);
      if (armCache?.key !== key) {
        const prof: Pt[] = [[1, -drop], [plateT, -drop], [zf, -t * 0.8], [zf, lip], [z1, lip]];
        const N2 = 20;
        if (seatKind === 'round') {
          const a1 = Math.asin(clamp((R - lip) / R, -1, 1));
          prof[4] = [plateT + R + R * Math.cos(a1), lip];
          prof[3] = [Math.max(prof[4]![0] + t * 0.7, zf - 1), lip];
          prof[2] = [prof[3]![0], Math.min(-t * 0.5, 0)];
          prof[0] = [1, prof[2]![1] - (prof[2]![0] - plateT)];
          prof[1] = [plateT, prof[0]![1]];
          for (let i = 1; i <= N2; i++) { const a = a1 + ((Math.PI - a1) * i) / N2; prof.push([plateT + R + R * Math.cos(a), R - R * Math.sin(a)]); }
          prof.push([1, R]);
        } else {
          prof.push([z1, 0], [plateT, 0], [plateT, 6], [1, 6]);
        }
        // Fill inner corners, then shrink and grow with a ball: all outer edges end up round.
        const side = k(new CrossSection(ccw(prof)));
        const fill = seatKind === 'round' ? 2 : 1;
        const filled = k(k(side.offset(fill, 'Round', 2, 24)).offset(-fill, 'Round', 2, 24));
        const core = k(k(filled.offset(-ROUND, 'Round', 2, 24)).simplify(0.05));
        const ball = k(Manifold.sphere(ROUND, 16));
        const lying = k(k(core.extrude(Math.max(0.5, aw - 2 * ROUND))).minkowskiSum(ball));
        // (z, y, x) to (x, y, z)
        const arm = k(k(lying.rotate(0, -90, 0)).translate(aw - ROUND, 0, 0)).trimByPlane([0, 0, 1], 0.5);
        armCache?.arm.delete();
        armCache = { key, arm };
      }
      const arm = armCache.arm, low = arm.boundingBox().min[1];
      // Side guards: straight prongs just outside the handles. A top-heavy tool that starts to tip
      // over the hook swings a handle into one. Their pointed underside prints without support.
      const posts: Pt[][] = [];
      if (p.hookAt === 'guarded') {
        const s = at[0]![1], gw = 8, gh = 26, yb = s - Math.min(25, 0.25 * (s - tb.y0)), ya = yb - gh, et = reach(yb - 1, yb);
        if (!et || ya < tb.y0) warnings.push('The handles are too short for side guards.');
        else for (const [g0, g1] of [[et[0] - c - gw, et[0] - c], [et[1] + c, et[1] + c + gw]] as Pt[]) {
          posts.push([[g0, yb], [g0, ya + gw / 2], [(g0 + g1) / 2, ya], [g1, ya + gw / 2], [g1, yb]]);
        }
      }
      const postXs = posts.flat().map(([x]) => x), postYs = posts.flat().map(([, y]) => y);
      const copies = copiesAt(Math.max(tb.x1 - tb.x0, Math.max(...armXs, ...postXs) - Math.min(...armXs, ...postXs) + aw));
      const yTop = Math.max(...seatYs) + (seatKind === 'round' ? R : 6) + 6;
      const x0 = Math.min(...armXs, ...postXs) - 1 + copies[0]!, x1 = Math.max(...armXs.map((x) => x + aw), ...postXs) + 1 + copies[copies.length - 1]!;
      const { cols, rows, box } = pegGrid(x0, x1, Math.min(...seatYs.map((y) => y + low), ...postYs), yTop);
      const arms = copies.flatMap((dx) => at.map(([x, y]) => k(arm.translate(x + dx, y, 0))));
      if (posts.length) {
        // The guards follow the handles' edges, carved only for lifting the tool over the hook's lip,
        // which is all it takes to take it off. So they touch as soon as the tool starts to tip.
        const hug = k(k(sweep(k(tool2.offset(c, 'Round', 2, 32)), lip + 2)).extrude(400).translate(0, 0, -200));
        const one = k(k(Manifold.union(posts.map((q) => k(k(new CrossSection(ccw(q))).extrude(z1 + 2 - 1)).translate(0, 0, 1)))).subtract(hug));
        arms.push(...copies.map((dx) => k(one.translate(dx, 0, 0))));
      }
      const parts = [plateSolid(box), ...arms];
      const text = inside ? null : label((L + N) / 2 + copies[0]!, Math.max(...seatYs) - 2, N - L - 3, 12, plateT - 0.5, plateT + 0.8);
      if (text) parts.push(text);
      const body = k(k(Manifold.union(parts)).trimByPlane([0, 1, 0], box.y0));
      const z = plateT + c;
      return {
        body, cols, rows, upright: true, copies, ghost: slab(tool2, z, z + p.toolThickness), y0: box.y0, y1: box.y1,
        view: { plate: k(rounded(box, 4)).toPolygons() as Pt[][], walls: frontOf(arms), lips: [] as Pt[][] },
      };
    }

    function loop() {
      // A sleeve is a loop that always has a floor, with the middle cut away: a grip on top, a cup below.
      const sleeve = p.style === 'sleeve';
      const c = p.clearance, w = p.wall, round = p.section === 'round';
      const floorY = tb.y0 - c, floor = sleeve || p.bandBottom < floorY - 1;
      const y0 = floor ? floorY - 3 : p.bandBottom;
      const y1 = Math.max(y0 + 8, Math.min(p.bandTop, tb.y1 - 1));
      const start = floor ? floorY : y0, h = y1 - y0, lift = h + 2;
      const at = reach(Math.max(start, tb.y0), y1);
      if (!at) throw new Error('The holder does not touch the tool. Move the band over it.');

      // The shaft can slip in through the front if it is clearly thinner than what rests in the loop.
      const shaft = floor ? null : reach(Math.max(tb.y0, y0 - lift), y0);
      const full = at[1] - at[0];
      const slotW = floor ? full * 0.45 : shaft ? shaft[1] - shaft[0] + 2 * c : 0;
      const slot = !sleeve && p.slot && slotW > 0 && slotW < 0.7 * (full + 2 * c);
      if (!sleeve && p.slot && !slot) warnings.push('No front slot here: the tool is about as wide below the loop as inside it, so it would fall out.');
      const from = slot && !floor ? Math.max(tb.y0, y0 - lift) : tb.y0;

      // Opening at each height: wide enough for everything that has to pass through it.
      const N = Math.max(6, Math.ceil(y1 - start)), dy = (y1 - start) / N;
      const spans: { y: number; lo: number; hi: number }[] = [];
      let lo = Infinity, hi = -Infinity, seen = from;
      for (let i = 0; i <= N; i++) {
        const y = start + i * dy, e = reach(seen, Math.max(seen + 0.1, y + dy));
        seen = Math.max(seen, y);
        if (e) { lo = Math.min(lo, e[0]); hi = Math.max(hi, e[1]); }
        if (hi > lo) spans.push({ y, lo, hi });
      }
      const halfT = round ? Math.max(...spans.map((s) => (s.hi - s.lo) / 2), ((e) => (e ? (e[1] - e[0]) / 2 : 0))(reach(y0, tb.y1))) : p.toolThickness / 2;
      const zc = plateT + halfT + c;
      const sec = (s: { lo: number; hi: number }, d: number): Pt[] => {
        const hw = Math.max(1, (s.hi - s.lo) / 2 + c) + d, hd = round ? hw : p.toolThickness / 2 + c + d;
        return roundRect((s.lo + s.hi) / 2, zc, hw, hd, round ? hw : Math.min(hw, 2.5 + d)); // square tools must still fit the corners
      };
      const last = spans[spans.length - 1]!, first = spans[0]!;

      // Outside: smooth, never leaning out more than 45 degrees, joined straight back to the plate.
      const outer = (g: number): Manifold => {
        const lowSpan = { ...first };
        for (const s of spans) {
          lowSpan.lo = Math.min(lowSpan.lo, s.lo + 0.8 * (s.y - y0));
          lowSpan.hi = Math.max(lowSpan.hi, s.hi - 0.8 * (s.y - y0));
        }
        const e = Math.min(1.8, w * 0.6), list: [number, Pt[]][] = [];
        const add = (y: number, s: { lo: number; hi: number }, d: number) => {
          const ps = sec(s, w + g + d), bx = bounds(ps);
          list.push([y, [...ps, [bx.x0, plateT - 1], [bx.x1, plateT - 1]]]);
        };
        add(y0, lowSpan, -0.6); add(y0 + 0.6, lowSpan, 0);
        for (let i = 0; i < spans.length; i += 4) if (spans[i]!.y > y0 + 1 && spans[i]!.y < y1 - e) add(spans[i]!.y, spans[i]!, 0);
        for (let i = 0; i <= 5; i++) { const a = (i * Math.PI) / 10; add(y1 - e + e * Math.sin(a), last, e * Math.cos(a) - e); }
        return loft(list);
      };
      const shell = outer(0);
      const cuts: Manifold[] = [];
      const mouth = Math.min(1.5, w * 0.45);
      const low: [number, Pt[]] = [floor ? start : y0 - 1, sec(first, 0)];
      const rings: [number, Pt[]][] = [low, ...spans.map((s): [number, Pt[]] => [s.y, sec(s, 0)])];
      for (let i = 1; i < rings.length; i++) if (rings[i]![0] > rings[i - 1]![0]) cuts.push(loft([rings[i - 1]!, rings[i]!]));
      for (let i = 0; i < 4; i++) { // rounded mouth
        const a0 = (i * Math.PI) / 8, a1 = ((i + 1) * Math.PI) / 8, f = (a: number): [number, Pt[]] => [y1 - mouth + mouth * Math.sin(a), sec(last, mouth - mouth * Math.cos(a))];
        cuts.push(loft([f(a0), f(a1)]));
      }
      cuts.push(loft([[y1, sec(last, mouth)], [y1 + 2, sec(last, mouth)]]));
      const front = shell.boundingBox().max[2];
      if (slot) {
        const cx = floor || !shaft ? (at[0] + at[1]) / 2 : (shaft[0] + shaft[1]) / 2, q = slotW / 2;
        const depth = round ? front - 2.5 : zc + p.toolThickness / 2 + c + w - 2.5;
        const key2: Pt[] = [[cx - q, zc], [cx + q, zc], [cx + q, depth], [cx + q + 3, front + 1], [cx - q - 3, front + 1], [cx - q, depth]];
        const from2 = floor ? start + 2 : y0 - 1;
        cuts.push(k(k(k(k(new CrossSection(ccw(key2))).extrude(y1 + 2 - from2)).rotate(90, 0, 0)).translate(0, y1 + 2, 0)));
      }
      const held = floor || spans.some((s) => {
        const e = extentAt(toolIn, s.y + c + 3);
        return s.y < y1 - 1 && !!e && (e[0] < s.lo - c || e[1] > s.hi + c);
      });
      if (!held) warnings.push('Nothing holds the tool up here. Move the band to where the tool gets wider, or down past its lower end.');

      const sb = shell.boundingBox();
      const copies = copiesAt(Math.max(tb.x1 - tb.x0, sb.max[0] - sb.min[0]));
      const onPlate = !!p.label && slot && !sleeve;
      const { cols, rows, box } = pegGrid(sb.min[0] - 1 + copies[0]!, sb.max[0] + 1 + copies[copies.length - 1]!, y0,
        // Tall enough for two rows of pegs; growing upwards keeps the loop itself on the print bed.
        Math.max(y1 + (onPlate ? 12 : 4), withPegs ? y0 + plateAbove(b) + b.pitch + tenonLow + 1.5 : 0));
      const one = [shell];
      if (p.label && !slot) {
        // Raised lettering that follows the curve of the loop; on a sleeve, around the grip.
        const text = label((sb.min[0] + sb.max[0]) / 2, sleeve ? y1 - 7 : y0 + h * 0.5, (sb.max[0] - sb.min[0]) * (round ? 0.7 : 0.85) - 2, sleeve ? 9 : h - 5, zc, front + 5);
        if (text) one.push(k(text.intersect(outer(0.7))));
      }
      if (sleeve) {
        // Window between cup and grip. Its top slopes at 45 degrees so the grip prints without support.
        const d = front - plateT, cupTop = start + clamp(h * 0.12, 10, 22), gripLow = y1 - 10;
        if (gripLow - d - cupTop >= 8) {
          const pts: [number, number, number][] = [];
          for (const x of [sb.min[0] - 1, sb.max[0] + 1])
            for (const [z, y] of [[plateT - 1.2, cupTop], [front + 2, cupTop], [front + 2, gripLow + 2], [plateT - 1.2, gripLow - d - 1.2]] as Pt[]) pts.push([x, y, z]);
          cuts.push(k(Manifold.hull(pts)));
        } else {
          warnings.push('Too short for a separate grip and cup, so this is one tube. Drag the line higher.');
        }
      }
      const ring = k(k(Manifold.union(one)).subtract(k(Manifold.union(cuts))));
      const all = copies.map((dx) => k(ring.translate(dx, 0, 0)));
      // The cavity also clears the plate, so nothing pokes into the tool.
      const gone = k(Manifold.union(copies.map((dx) => k(k(Manifold.union(cuts)).translate(dx, 0, 0)))));
      const back = k(k(plateSolid(box)).subtract(k(gone.trimByPlane([0, 0, 1], plateT - 0.01))));
      const parts = [back, ...all];
      if (onPlate) {
        const base = Math.max(y1 + 1, box.y1 - 12);
        const text = label((box.x0 + box.x1) / 2, (base + box.y1) / 2, box.x1 - box.x0 - 5, box.y1 - base - 3, plateT - 0.5, plateT + 0.8);
        if (text) parts.push(text);
      }
      const z = zc - p.toolThickness / 2;
      let ghost = round ? null : slab(tool2, z, z + p.toolThickness);
      if (!ghost) {
        const turned: Manifold[] = [], n = 60;
        let prev: [number, Pt[]] | null = null;
        for (let i = 0; i <= n; i++) {
          const y = tb.y0 + 0.2 + ((tb.y1 - tb.y0 - 0.4) * i) / n, e = extentAt(toolIn, y);
          const cur: [number, Pt[]] | null = e ? [y, roundRect((e[0] + e[1]) / 2, zc, (e[1] - e[0]) / 2, (e[1] - e[0]) / 2, 1e3, 5)] : null;
          if (prev && cur) turned.push(loft([prev, cur]));
          prev = cur;
        }
        ghost = k(Manifold.union(turned));
      }
      return {
        body: k(Manifold.union(parts)), cols, rows, upright: true, copies, ghost, y0, y1,
        view: { plate: k(rounded(box, 4)).toPolygons() as Pt[][], walls: frontOf(all), lips: [] as Pt[][] },
      };
    }

    // Pegs. Press-in ones have flat sides so they print lying down, along the strong direction.
    const sockD = plateT - 1, side = 0.8 * r;
    const tube = (path: Pt[]): Manifold => {
      const parts: Manifold[] = [];
      for (let i = 1; i < path.length; i++) {
        const ends = [path[i - 1]!, path[i]!].map(([z, y]) => k(k(Manifold.sphere(r, 24)).translate(0, y, z)));
        parts.push(k(Manifold.hull(ends)));
      }
      return k(Manifold.union(parts));
    };
    const box = (x0: number, x1: number, ya: number, yb: number, z0: number, z1: number) =>
      k(k(Manifold.cube([x1 - x0, yb - ya, z1 - z0])).translate(x0, ya, z0));
    const tenonTop = r - 0.4;
    const makePeg = (path: Pt[]): Manifold => {
      const inner: Pt[] = [[p.mount === 'fused' ? 1 : 0.5, 0], ...path.slice(1)];
      let m = tube(inner);
      if (p.mount === 'separate') {
        m = k(m.trimByPlane([0, 0, -1], 0)); // nothing round inside the socket
        m = k(m.add(box(-r, r, -tenonLow, tenonTop, 0, sockD - 0.2)));
        m = k(k(m.trimByPlane([1, 0, 0], -side)).trimByPlane([-1, 0, 0], -side));
      } else {
        m = k(m.trimByPlane([0, 0, -1], -Math.min(1, plateT / 2)));
      }
      return m;
    };
    const spots: Pt[] = [];
    const placed: Manifold[] = [], loose: Manifold[] = [];
    if (withPegs) {
      const hook = makePeg(hookPath(b)), stud = isSlot(b) ? hook : makePeg(studPath(b));
      rows.forEach((y, ri) => cols.forEach((x) => {
        const peg = ri === 0 ? hook : stud;
        spots.push([x, y]);
        placed.push(k(peg.translate(x, y, 0)));
        loose.push(peg);
      }));
      if (p.mount === 'separate') {
        const f = p.pegFit;
        for (const [x, y] of spots) body = k(body.subtract(box(x - side - f, x + side + f, y - tenonLow - f, y + tenonTop + f, -1, sockD)));
      } else {
        body = k(Manifold.union([body, ...placed]));
      }
    }

    // Magnets, sunk into the plate right behind the tool.
    const magnets: Pt[] = [];
    if (p.magnets > 0 && !reachesOut(p.style)) {
      const { y0, y1 } = out3;
      const R = p.magnetDia / 2 + 0.1;
      const z0 = plateT - p.magnetDepth;
      if (z0 < 0.6) {
        warnings.push(`The back plate is too thin for these magnets. Make it at least ${sizes([p.magnetDepth + 0.6], 1)}.`);
      } else {
        const lo = Math.max(y0, tb.y0), hi = Math.min(y1, tb.y1), bin = (hi - lo) / p.magnets;
        const free: { at: Pt; room: number }[] = [];
        for (let y = lo + R; y <= hi - R; y += 1) {
          for (let x = tb.x0; x <= tb.x1; x += 1) {
            const at: Pt = [x, y];
            if (!inside(at, toolIn)) continue;
            const room = Math.min(edgeDist(at, toolIn), 2 * R);
            if (room < R + 0.3) continue;
            if (p.mount === 'separate' && spots.some((s) => Math.abs(s[0] - x) < side + R + 1 && y > s[1] - tenonLow - R - 1 && y < s[1] + tenonTop + R + 1)) continue;
            free.push({ at, room });
          }
        }
        // Spread evenly along the tool; where it is too narrow, take the nearest spot with room.
        for (let i = 0; i < p.magnets; i++) {
          const mid = lo + (i + 0.5) * bin;
          let best = -Infinity, at: Pt | null = null;
          for (const c of free) {
            if (magnets.some((m) => Math.hypot(m[0] - c.at[0], m[1] - c.at[1]) < 2 * R + 2)) continue;
            const score = c.room - 0.15 * Math.abs(c.at[1] - mid);
            if (score > best) { best = score; at = c.at; }
          }
          if (at) {
            magnets.push(at);
            body = k(body.subtract(k(k(Manifold.cylinder(p.magnetDepth + 0.01, R, R, 48)).translate(at[0], at[1], z0))));
          }
        }
        if (magnets.length < p.magnets) warnings.push(`Only ${magnets.length} of ${p.magnets} magnets fit behind the tool. Use smaller magnets or a taller holder.`);
      }
    }

    if (body.status() !== 'NoError') throw new Error(`Geometry error: ${body.status()}`);
    const pieces = body.decompose();
    pieces.forEach(k);
    if (pieces.length > 1) warnings.push('The holder comes out in several pieces. Increase the wall thickness.');

    // Print layout.
    const bed = k(upright ? body.rotate(90, 0, 0) : body);
    const bb = bed.boundingBox();
    const out: TriMesh[] = [mesh(k(bed.translate(-bb.min[0], -bb.min[1], -bb.min[2])))];
    if (p.mount === 'separate') {
      let x = 0, row = 0;
      const y = -6, width = Math.max(60, bb.max[0] - bb.min[0]);
      for (const peg of loose) {
        const lay = k(peg.rotate(0, 90, 0)), lb = lay.boundingBox();
        const w = lb.max[0] - lb.min[0], h = lb.max[1] - lb.min[1];
        if (x > 0 && x + w > width) { x = 0; row++; }
        out.push(mesh(k(lay.translate(x - lb.min[0], y - row * 22 - h - lb.min[1], -lb.min[2]))));
        x += w + 5;
      }
    }
    const print = mergeMeshes(out);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    print.positions.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3]!, v); hi[i % 3] = Math.max(hi[i % 3]!, v); });

    return {
      body: mesh(body),
      pegs: mergeMeshes(p.mount === 'separate' ? placed.map(mesh) : []),
      print,
      printSize: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!],
      volumeCm3: (body.volume() + (p.mount === 'separate' ? loose.reduce((s, m) => s + m.volume(), 0) : 0)) / 1000,
      view: {
        ...out3.view, pegs: spots, magnets,
      },
      ghost: mesh(out3.ghost), copies: out3.copies,
      pegCount: spots.length,
      upright,
      hookStep,
      warnings,
    };
  } finally {
    for (const o of new Set(arena)) o.delete();
  }
}

export const DEFAULTS: Omit<Params, 'bandBottom' | 'bandTop' | 'board'> = {
  style: 'hooks', section: 'flat', slot: true, seat: 'round', hookAt: 'outside', level: false, armWidth: 14, lipHeight: 8, count: 1, spacing: 0, label: null,
  toolThickness: 20, clearance: 0.8, wall: 3, plate: 5, lip: 4, rim: 10, slide: 0, contour: true,
  mount: 'separate', pegEvery: 0, pegFit: 0.15, magnets: 0, magnetDia: 8, magnetDepth: 3,
};

export const bandLimits = (tool: Pt[]): Pt => {
  const b = bounds(tool);
  return [b.y0 - 12, b.y1 + 12];
};
