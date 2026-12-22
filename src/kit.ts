/** Small helpers on top of manifold-3d that every builder shares. */
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Box2 } from './geometry';
import type { TriMesh } from './stl';

export function makeKit(wasm: ManifoldToplevel) {
  const { CrossSection, Manifold } = wasm;
  const arena = new Set<{ delete(): void }>();
  /** Keeps a WASM object until free(). Everything the engine returns has to go through here. */
  const k = <T extends { delete(): void }>(o: T): T => (arena.add(o), o);
  const rect = (b: Box2): CrossSection => k(k(CrossSection.square([b.x1 - b.x0, b.y1 - b.y0])).translate(b.x0, b.y0));
  return {
    CrossSection, Manifold, k, rect,
    rounded(b: Box2, r: number): CrossSection {
      const q = Math.min(r, (b.x1 - b.x0) / 2 - 0.1, (b.y1 - b.y0) / 2 - 0.1);
      return k(rect({ x0: b.x0 + q, y0: b.y0 + q, x1: b.x1 - q, y1: b.y1 - q }).offset(q, 'Round', 2, 48));
    },
    slab: (c: CrossSection, z0: number, z1: number): Manifold => k(k(c.extrude(z1 - z0)).translate(0, 0, z0)),
    box: (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Manifold =>
      k(k(Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate(x0, y0, z0)),
    mesh(m: Manifold): TriMesh {
      const g = m.getMesh(), n = g.numProp, count = g.vertProperties.length / n;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) positions[i * 3 + j] = g.vertProperties[i * n + j]!;
      return { positions, indices: new Uint32Array(g.triVerts) };
    },
    free(): void {
      for (const o of arena) o.delete();
      arena.clear();
    },
  };
}
export type Kit = ReturnType<typeof makeKit>;
