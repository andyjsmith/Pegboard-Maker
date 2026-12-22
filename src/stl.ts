export interface TriMesh { positions: Float32Array; indices: Uint32Array }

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
