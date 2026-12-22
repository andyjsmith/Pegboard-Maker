import Module, { type ManifoldToplevel } from 'manifold-3d';
import { expect } from 'vitest';
import { suggestBand, suggestGrab, type Pt } from '../src/geometry';
import { DEFAULTS, type Holder, type Params } from '../src/holder';
import { BOARDS } from '../src/pegs';
import type { TriMesh } from '../src/stl';

type Pt3 = [number, number, number];
export const wasm: ManifoldToplevel = await Module();
wasm.setup();

// Wall coordinates, y up, mm.
export const hammer: Pt[] = [[-14, -150], [14, -150], [12, -40], [9, 110], [55, 110], [55, 138], [-50, 138], [-50, 110], [-9, 110], [-12, -40]];
export const driver: Pt[] = [[-3, -100], [3, -100], [3, 0], [14, 8], [15, 90], [-15, 90], [-14, 8], [-3, 0]];
export const pliers: Pt[] = [[0, -70], [8, -40], [20, -10], [10, 0], [30, 90], [18, 92], [0, 10], [-18, 92], [-30, 90], [-10, 0], [-20, -10], [-8, -40]];

export const params = (tool: Pt[], o: Partial<Params> = {}): Params => {
  const style = o.style ?? 'cradle';
  const s = style === 'hooks' ? { bottom: suggestGrab(tool).y, top: 0 } : suggestBand(tool, style === 'loop' ? 28 : 70);
  return { ...DEFAULTS, style, bandBottom: s.bottom, bandTop: s.top, board: BOARDS.us14.board, ...o };
};

/** Every directed edge must be matched by its reverse: closed, consistently oriented. */
export function closed(m: TriMesh): boolean {
  const e = new Map<string, number>();
  const key = (i: number) => [0, 1, 2].map((k) => m.positions[i * 3 + k]).join();
  for (let t = 0; t < m.indices.length; t += 3) for (let j = 0; j < 3; j++) {
    const a = key(m.indices[t + j]!), b = key(m.indices[t + ((j + 1) % 3)]!);
    e.set(`${a}|${b}`, (e.get(`${a}|${b}`) ?? 0) + 1);
    e.set(`${b}|${a}`, (e.get(`${b}|${a}`) ?? 0) - 1);
  }
  return [...e.values()].every((v) => v === 0);
}
export function volume(m: TriMesh): number {
  let v = 0;
  const p = (i: number) => [0, 1, 2].map((k) => m.positions[m.indices[i]! * 3 + k]!) as [number, number, number];
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [p(t), p(t + 1), p(t + 2)];
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

// Wire strippers hanging head up, handles parted: the V between them closes at y = 45.
export const strippers: Pt[] = [[-22, 110], [-22, 60], [-50, -110], [-30, -110], [0, 45], [30, -110], [50, -110], [22, 60], [22, 110]];

export const solid = (m: TriMesh) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
export const sound = (h: Holder) => {
  expect(h.warnings).toEqual([]);
  expect(closed(h.body)).toBe(true); expect(closed(h.print)).toBe(true);
  expect(solid(h.body).status()).toBe('NoError');
  expect(solid(h.body).decompose().length).toBe(1);
};
/** Area facing down more steeply than 45 degrees that is not on the bed. The roofs of the small peg sockets (15 mm² each) bridge fine. */
export const overhang = (h: Holder) => {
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
