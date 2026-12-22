/** The pegs as solids, the sockets they press into, and a small test piece for checking both. */
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Pt } from './geometry';
import { makeKit, type Kit } from './kit';
import { hookPath, isSlot, pegRadius, studPath, type Board } from './pegs';
import type { Part } from './stl';

/** How far the flat end of a press-in peg reaches below its axis. */
export const TENON_LOW = 8;
/** Press-in pegs need at least this much plate to sit in. */
export const plateFor = (plate: number, separate: boolean): number => (separate ? Math.max(plate, 4) : plate);

export function makePegs(kit: Kit, b: Board, plateT: number, separate: boolean) {
  const { k, box, Manifold } = kit;
  const r = pegRadius(b), depth = plateT - 1, side = 0.8 * r, top = r - 0.4;
  const make = (path: Pt[]): Manifold => {
    const line: Pt[] = [[separate ? 0.5 : 1, 0], ...path.slice(1)];
    const parts: Manifold[] = [];
    for (let i = 1; i < line.length; i++) {
      parts.push(k(Manifold.hull([line[i - 1]!, line[i]!].map(([z, y]) => k(k(Manifold.sphere(r, 24)).translate(0, y, z))))));
    }
    const m = k(Manifold.union(parts));
    if (!separate) return k(m.trimByPlane([0, 0, -1], -Math.min(1, plateT / 2)));
    // Nothing round inside the socket, and flat sides: it prints lying down, along the strong direction.
    const whole = k(k(m.trimByPlane([0, 0, -1], 0)).add(box(-r, r, -TENON_LOW, top, 0, depth - 0.2)));
    return k(k(whole.trimByPlane([1, 0, 0], -side)).trimByPlane([-1, 0, 0], -side));
  };
  const hook = make(hookPath(b));
  return {
    hook, stud: isSlot(b) ? hook : make(studPath(b)), side, top,
    socket: ([x, y]: Pt, gap: number): Manifold => box(x - side - gap, x + side + gap, y - TENON_LOW - gap, y + top + gap, -1, depth),
    /** Turned onto its flat side for printing. */
    lying: (peg: Manifold): Manifold => k(peg.rotate(0, 90, 0)),
  };
}

export interface TestPiece { parts: Part[]; gaps: number[] }

/**
 * One hook, one straight peg, and a block with three sockets marked I, II and III, each a little looser
 * than the last. The block is printed the same way up as the holder, because that changes the fit.
 */
export function buildTestPiece(wasm: ManifoldToplevel, p: { board: Board; plate: number; pegFit: number; upright: boolean }): TestPiece {
  const kit = makeKit(wasm), { k, box, mesh } = kit;
  try {
    const plateT = plateFor(p.plate, true), pegs = makePegs(kit, p.board, plateT, true);
    const low = Math.max(0, p.pegFit - 0.1), gaps = [0, 1, 2].map((i) => Math.round((low + i * 0.1) * 100) / 100);
    const pitch = 2 * (pegs.side + gaps[2]!) + 6, w = 3 * pitch + 2, y0 = -TENON_LOW - 5, y1 = pegs.top + 3;
    let block = box(-w / 2, w / 2, y0, y1, 0, plateT);
    gaps.forEach((gap, i) => {
      const x = (i - 1) * pitch;
      block = k(block.subtract(pegs.socket([x, 0], gap)));
      // Marks beside the open end of the socket, on the face you look at while pressing the peg in.
      for (let n = 0; n <= i; n++) block = k(block.subtract(box(x + (n - i / 2) * 2 - 0.5, x + (n - i / 2) * 2 + 0.5, y0 + 1.2, y0 + 3.8, -1, 0.6)));
    });
    const parts: Part[] = [];
    let x = 0;
    const put = (name: string, m: Manifold) => {
      const b = m.boundingBox();
      parts.push({ name, mesh: mesh(k(m.translate(x - b.min[0], -b.min[1], -b.min[2]))) });
      x += b.max[0] - b.min[0] + 5;
    };
    put('Socket test', p.upright ? k(block.rotate(90, 0, 0)) : block);
    put('Hook', pegs.lying(pegs.hook));
    if (pegs.stud !== pegs.hook) put('Peg', pegs.lying(pegs.stud));
    return { parts, gaps };
  } finally {
    kit.free();
  }
}
