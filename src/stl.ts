export interface TriMesh { positions: Float32Array; indices: Uint32Array }
/** One printable piece, placed on the bed. */
export interface Part { name: string; mesh: TriMesh }

export function meshSize(m: TriMesh): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  m.positions.forEach((v, i) => { lo[i % 3] = Math.min(lo[i % 3]!, v); hi[i % 3] = Math.max(hi[i % 3]!, v); });
  return [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
}

/** Smallest turn (degrees) at which the print fits the bed, or null when it never does. */
export function bedAngle(m: TriMesh, [w, d, h]: [number, number, number]): number | null {
  if (meshSize(m)[2] > h) return null;
  for (let deg = 0; deg <= 90; deg += 5) {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i]! * c - m.positions[i + 1]! * s, y = m.positions[i]! * s + m.positions[i + 1]! * c;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 - x0 <= w && y1 - y0 <= d) return deg;
  }
  return null;
}

export function mergeMeshes(list: TriMesh[]): TriMesh {
  const positions = new Float32Array(list.reduce((s, m) => s + m.positions.length, 0));
  const indices = new Uint32Array(list.reduce((s, m) => s + m.indices.length, 0));
  let p = 0, i = 0;
  for (const m of list) {
    positions.set(m.positions, p);
    for (const k of m.indices) indices[i++] = k + p / 3;
    p += m.positions.length;
  }
  return { positions, indices };
}

/** Binary STL, millimetres, Z up. */
export function toSTL(m: TriMesh): ArrayBuffer {
  const n = m.indices.length / 3;
  const buf = new ArrayBuffer(84 + n * 50), v = new DataView(buf);
  v.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const P = [0, 1, 2].map((k) => {
      const i = m.indices[t * 3 + k]! * 3;
      return [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!] as const;
    });
    const [a, b, c] = P as [typeof P[0], typeof P[0], typeof P[0]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    const nx = u[1] * w[2] - u[2] * w[1], ny = u[2] * w[0] - u[0] * w[2], nz = u[0] * w[1] - u[1] * w[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const f of [nx / l, ny / l, nz / l, ...a, ...b, ...c]) { v.setFloat32(o, f, true); o += 4; }
    o += 2;
  }
  return buf;
}
