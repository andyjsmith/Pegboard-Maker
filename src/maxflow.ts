/**
 * Minimum cut on an image grid (Boykov-Kolmogorov: two search trees that are kept and repaired between
 * augmentations). Only unknown pixels become nodes; decided neighbours are folded into the terminal links.
 */
const DX = [1, 0, 1, -1], DY = [0, 1, 1, 1]; // the other four directions are the reverses, 4 higher

export interface GridCut {
  width: number;
  height: number;
  /** 0: decided background, 1: decided tool, 2: to be worked out. Replaced by 0 or 1. */
  label: Uint8Array;
  /** Cost of calling a pixel background, and of calling it tool. */
  asBack: Float32Array;
  asTool: Float32Array;
  /** Cost of an outline between a pixel and its neighbour to the right, below, below right, below left. */
  edge: Float32Array[];
}

export function gridCut({ width: w, height: h, label, asBack, asTool, edge }: GridCut): void {
  const id = new Int32Array(w * h).fill(-1), at: number[] = [];
  for (let i = 0; i < label.length; i++) if (label[i] === 2) { id[i] = at.length; at.push(i); }
  const n = at.length;
  if (!n) return;
  const to = new Int32Array(n * 8).fill(-1), cap = new Float32Array(n * 8), tr = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const i = at[v]!, x = i % w, y = (i / w) | 0;
    tr[v] = asBack[i]! - asTool[i]!; // positive: linked to the tool side
    for (let d = 0; d < 8; d++) {
      const s = d < 4 ? 1 : -1, nx = x + s * DX[d & 3]!, ny = y + s * DY[d & 3]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx, c = edge[d & 3]![d < 4 ? i : j]!;
      if (id[j]! >= 0) { to[v * 8 + d] = id[j]!; cap[v * 8 + d] = c; }
      else tr[v]! += label[j] === 1 ? c : -c;
    }
  }

  const FREE = 0, S = 1, T = 2, ROOT = -1, NONE = -2;
  const tree = new Uint8Array(n), parent = new Int32Array(n).fill(NONE); // parent: arc from the node to its parent
  const stamp = new Int32Array(n), depth = new Int32Array(n), queued = new Uint8Array(n);
  let queue: number[] = [], head = 0, time = 0;
  const activate = (v: number) => { if (!queued[v]) { queued[v] = 1; queue.push(v); } };
  const back = (a: number) => to[a]! * 8 + ((a & 7) ^ 4);
  for (let v = 0; v < n; v++) if (tr[v] !== 0) { tree[v] = tr[v]! > 0 ? S : T; parent[v] = ROOT; activate(v); }

  const orphans: number[] = [];
  /** Distance to the root, or -1 when the branch has been cut off. Remembers the answer along the way. */
  const rooted = (v: number): number => {
    let u = v, d = 0;
    for (;;) {
      if (stamp[u] === time) { d += depth[u]!; break; }
      const a = parent[u]!;
      if (a === NONE) return -1;
      d++;
      if (a === ROOT) { stamp[u] = time; depth[u] = 1; break; }
      u = to[a]!;
    }
    for (let q = v, k = d; stamp[q] !== time; q = to[parent[q]!]!) { stamp[q] = time; depth[q] = k--; }
    return d;
  };

  let v = -1;
  for (;;) {
    if (v < 0 || tree[v] === FREE) {
      v = -1;
      while (head < queue.length) {
        const q = queue[head++]!;
        queued[q] = 0;
        if (tree[q] !== FREE) { v = q; break; }
      }
      if (head > 100_000) { queue = queue.slice(head); head = 0; }
      if (v < 0) break;
    }
    // Grow until the trees touch.
    let bridge = -1; // arc from the S tree to the T tree
    for (let a = v * 8; a < v * 8 + 8; a++) {
      const u = to[a]!;
      if (u < 0) continue;
      const b = back(a);
      if ((tree[v] === S ? cap[a]! : cap[b]!) <= 0) continue;
      if (tree[u] === FREE) { tree[u] = tree[v]!; parent[u] = b; stamp[u] = stamp[v]!; depth[u] = depth[v]! + 1; activate(u); }
      else if (tree[u] !== tree[v]) { bridge = tree[v] === S ? a : b; break; }
      else if (stamp[u]! <= stamp[v]! && depth[u]! > depth[v]!) { parent[u] = b; stamp[u] = stamp[v]!; depth[u] = depth[v]! + 1; }
    }
    time++;
    if (bridge < 0) { v = -1; continue; }

    // Push as much as fits along the path.
    const s0 = to[back(bridge)]!, t0 = to[bridge]!;
    let f = cap[bridge]!, u = s0;
    for (; parent[u] !== ROOT; u = to[parent[u]!]!) f = Math.min(f, cap[back(parent[u]!)]!);
    f = Math.min(f, tr[u]!);
    for (u = t0; parent[u] !== ROOT; u = to[parent[u]!]!) f = Math.min(f, cap[parent[u]!]!);
    f = Math.min(f, -tr[u]!);
    cap[bridge]! -= f; cap[back(bridge)]! += f;
    const orphan = (q: number) => { parent[q] = NONE; orphans.push(q); };
    for (u = s0; parent[u] !== ROOT;) {
      const a = parent[u]!, up = to[a]!, down = back(a);
      cap[a]! += f; cap[down]! -= f;
      if (cap[down]! <= 0) { cap[down] = 0; orphan(u); }
      u = up;
    }
    tr[u]! -= f;
    if (tr[u]! <= 0) { tr[u] = 0; orphan(u); }
    for (u = t0; parent[u] !== ROOT;) {
      const a = parent[u]!, up = to[a]!;
      cap[a]! -= f; cap[back(a)]! += f;
      if (cap[a]! <= 0) { cap[a] = 0; orphan(u); }
      u = up;
    }
    tr[u]! += f;
    if (tr[u]! >= 0) { tr[u] = 0; orphan(u); }

    // Find new parents for the branches that came loose.
    while (orphans.length) {
      const o = orphans.pop()!, side = tree[o]!;
      let best = -1, bd = Infinity;
      for (let a = o * 8; a < o * 8 + 8; a++) {
        const q = to[a]!;
        if (q < 0 || tree[q] !== side || (side === S ? cap[back(a)]! : cap[a]!) <= 0) continue;
        const d = rooted(q);
        if (d >= 0 && d < bd) { bd = d; best = a; }
      }
      if (best >= 0) { parent[o] = best; stamp[o] = time; depth[o] = bd + 1; continue; }
      stamp[o] = 0;
      for (let a = o * 8; a < o * 8 + 8; a++) {
        const q = to[a]!;
        if (q < 0 || tree[q] !== side) continue;
        if ((side === S ? cap[back(a)]! : cap[a]!) > 0) activate(q);
        if (parent[q]! >= 0 && to[parent[q]!] === o) orphan(q);
      }
      tree[o] = FREE;
    }
  }
  for (let q = 0; q < n; q++) label[at[q]!] = tree[q] === S ? 1 : 0;
}
