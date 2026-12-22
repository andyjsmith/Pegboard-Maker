/** Pegboard systems and the hook that fits them. Side view: z points out of the wall, y up, board front face at z = 0. */
import type { Pt } from './geometry';

export interface Board {
  /** Hole spacing. */
  pitch: number;
  /** Round hole diameter, or slot width. */
  hole: number;
  /** Slot height; equal to `hole` for round holes. */
  slot: number;
  thickness: number;
}
export type BoardId = 'us14' | 'us316' | 'skadis' | 'custom';

export const BOARDS: Record<BoardId, { name: string; board: Board }> = {
  us14: { name: '1/4″ holes, 1″ apart (standard US)', board: { pitch: 25.4, hole: 6.35, slot: 6.35, thickness: 6.35 } },
  us316: { name: '3/16″ holes, 1″ apart (thin board)', board: { pitch: 25.4, hole: 4.76, slot: 4.76, thickness: 3.2 } },
  skadis: { name: 'IKEA Skådis', board: { pitch: 40, hole: 5, slot: 15, thickness: 5 } },
  custom: { name: 'Custom', board: { pitch: 25, hole: 6, slot: 6, thickness: 5 } },
};

export const isSlot = (b: Board): boolean => b.slot >= b.hole * 1.8;

/** Peg radius. Round-hole hooks are thinner than the hole so that they can tilt in. */
export const pegRadius = (b: Board): number => (isSlot(b) ? (b.hole * 0.88) / 2 : b.hole * 0.35);

/** The peg rests on the bottom of its hole: how far its axis sits below the hole's centre. */
export const seatDrop = (b: Board): number => b.slot / 2 - pegRadius(b);

/** How far the plate may reach above the hook's axis without stopping it from tilting in. */
export const plateAbove = (b: Board): number => pegRadius(b) + 1;

/** Hook centreline. Round holes: tip rises behind the board (tilt in). Slots: tip points down (push in, drop). */
export function hookPath(b: Board): Pt[] {
  const r = pegRadius(b), slot = isSlot(b);
  const start = -(b.thickness + (slot ? 0.4 : 0));
  const bend = slot ? r + 0.2 : 4;
  const a = ((slot ? 90 : 60) * Math.PI) / 180;
  const rise = slot ? 5 : b.slot + 3.5 - 2 * r;
  const pts: Pt[] = [[0, 0]];
  for (let i = 0; i <= 8; i++) pts.push([start - bend * Math.sin((a * i) / 8), bend - bend * Math.cos((a * i) / 8)]);
  const e = pts[pts.length - 1]!;
  const len = Math.max(0.5, (rise - e[1]) / Math.sin(a));
  pts.push([e[0] - Math.cos(a) * len, e[1] + Math.sin(a) * len]);
  return slot ? pts.map(([z, y]) => [z, -y]) : pts;
}

export function studPath(b: Board): Pt[] {
  return isSlot(b) ? hookPath(b) : [[0, 0], [-Math.max(1, b.thickness - pegRadius(b) - 0.3), 0]];
}

function dense(path: Pt[]): Pt[] {
  const out: Pt[] = [path[0]!];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!, n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/**
 * Simulates pulling the mounted holder off the board: searches all moves and tilts in
 * side view for a collision-free way out. If there is one, the hook also goes in.
 */
export function hookInserts(b: Board, path: Pt[] = hookPath(b)): boolean {
  const r = pegRadius(b), h = b.slot / 2, t = b.thickness, y0 = -seatDrop(b), T = 0.06;
  const axis = dense(path).map(([z, y]): Pt => [z, y + y0]);
  const skin: Pt[] = [];
  for (const [z, y] of axis) {
    for (let a = 0; a < 18; a++) {
      const q: Pt = [z + r * Math.cos((a * Math.PI) / 9), y + r * Math.sin((a * Math.PI) / 9)];
      if (q[0] < 0 && !axis.some((c) => Math.hypot(c[0] - q[0], c[1] - q[1]) < r - 0.02)) skin.push(q);
    }
  }
  const plate: Pt[] = [];
  for (let y = y0 + plateAbove(b); y > -20; y -= 0.5) plate.push([0.02, y]);
  const corners: Pt[] = [[0, h], [0, -h], [-t, h], [-t, -h]];
  const S = 0.2, D = (2.5 * Math.PI) / 180;
  const free = (i: number, j: number, k: number): boolean => {
    const z = i * S, y = j * S, C = Math.cos(k * D), N = Math.sin(k * D);
    for (const [a, c] of plate) if (a * C - c * N + z < -T && Math.abs(a * N + c * C + y) > h) return false;
    for (const [a, c] of skin) {
      const Z = a * C - c * N + z;
      if (Z < -T && Z > -t + T && Math.abs(a * N + c * C + y) > h + T) return false;
    }
    for (const [a, c] of corners) {
      const dz = a - z, dy = c - y, Z = dz * C + dy * N, Y = -dz * N + dy * C;
      if (axis.some((p) => Math.hypot(p[0] - Z, p[1] - Y) < r - T)) return false;
    }
    return true;
  };
  const stack: [number, number, number][] = [[0, 0, 0], [1, 0, 0]];
  const seen = new Set<string>();
  while (stack.length) {
    const [i, j, k] = stack.pop()!;
    const C = Math.cos(k * D), N = Math.sin(k * D);
    if (skin.every(([a, c]) => a * C - c * N + i * S > 0)) return true;
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (let g = -1; g <= 1; g++) {
      const n: [number, number, number] = [i + a, j + c, k + g];
      if (n[0] < -3 || n[0] > 110 || Math.abs(n[1]) > 75 || n[2] < -2 || n[2] > 40) continue;
      const key = n.join();
      if (seen.has(key)) continue;
      seen.add(key);
      if (free(...n)) stack.push(n);
    }
  }
  return false;
}
