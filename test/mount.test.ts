import { describe, expect, it } from 'vitest';
import { buildTestPiece } from '../src/mount';
import { BOARDS, type BoardId } from '../src/pegs';
import { closed, solid, wasm } from './helpers';

describe('test piece', () => {
  it('has three sockets, each looser than the last, and the pegs that go in them', () => {
    for (const id of ['us14', 'us316', 'skadis'] as BoardId[]) for (const upright of [true, false]) {
      const t = buildTestPiece(wasm, { board: BOARDS[id].board, plate: 5, pegFit: 0.15, upright });
      expect(t.gaps).toEqual([0.05, 0.15, 0.25]);
      expect(t.parts.map((p) => p.name)).toEqual(id === 'skadis' ? ['Socket test', 'Hook'] : ['Socket test', 'Hook', 'Peg']);
      for (const { mesh, name } of t.parts) {
        expect(closed(mesh), name).toBe(true);
        expect(solid(mesh).decompose().length, name).toBe(1);
        expect(solid(mesh).boundingBox().min[2]).toBeCloseTo(0, 4);
      }
      // Nothing overlaps on the bed.
      const [a, b] = t.parts.map((p) => solid(p.mesh));
      expect(a!.intersect(b!).volume()).toBe(0);
    }
  });
  it('never asks for a negative gap', () => {
    expect(buildTestPiece(wasm, { board: BOARDS.us14.board, plate: 5, pegFit: 0, upright: true }).gaps).toEqual([0, 0.1, 0.2]);
  });
});
