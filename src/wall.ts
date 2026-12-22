/** Front view of the holder on the pegboard, with the two draggable band edges. */
import { bounds, clamp, type Affine, type Pt } from './geometry';
import type { Holder } from './holder';
import { isSlot, pegRadius, seatDrop, type Board } from './pegs';

export interface WallData {
  tool: Pt[];
  holder: Holder | null;
  board: Board;
  photo: { url: string; w: number; h: number; m: Affine };
  bottom: number;
  /** null: the holder has a single line to drag. */
  top: number | null;
  magnetR: number;
}

/** Centres of the board holes in a region, aligned with the holder's pegs. */
export function boardHoles(b: Board, anchor: Pt, x0: number, y0: number, x1: number, y1: number): Pt[] {
  const out: Pt[] = [];
  const add = (ox: number, oy: number) => {
    for (let i = Math.ceil((x0 - ox) / b.pitch); ox + i * b.pitch <= x1; i++)
      for (let j = Math.ceil((y0 - oy) / b.pitch); oy + j * b.pitch <= y1; j++) out.push([ox + i * b.pitch, oy + j * b.pitch]);
  };
  const ay = anchor[1] + seatDrop(b);
  add(anchor[0], ay);
  if (isSlot(b)) add(anchor[0] + b.pitch / 2, ay + b.pitch / 2); // Skådis rows are staggered
  return out;
}

const path = (rings: Pt[][]): string =>
  rings.map((r) => `M${r.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`).join('');

export class WallView {
  onBand: (which: 'top' | 'bottom', y: number) => void = () => {};
  private data: WallData | null = null;
  private drag: 'top' | 'bottom' | null = null;

  constructor(private svg: SVGSVGElement) {
    svg.addEventListener('pointerdown', (e) => {
      const g = (e.target as Element).getAttribute('data-edge');
      if (g !== 'top' && g !== 'bottom') return;
      this.drag = g;
      try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      e.preventDefault();
    });
    svg.addEventListener('pointermove', (e) => {
      const m = svg.getScreenCTM();
      if (!this.drag || !this.data || !m) return;
      const b = bounds(this.data.tool), y = -new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).y;
      this.onBand(this.drag, clamp(y, b.y0 - 12, b.y1 + 12));
    });
    const end = () => { this.drag = null; };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  }

  render(d: WallData): void {
    this.data = d;
    const t = bounds(d.tool), m = 22, b = d.board, v = d.holder?.view;
    const copies = d.holder?.copies ?? [0], span = Math.max(...copies);
    const half = Math.max(t.x1, -t.x0, 45) + span + m;
    this.svg.setAttribute('viewBox', [-half, -t.y1 - m, half * 2, t.y1 - t.y0 + 2 * m].map((n) => n.toFixed(2)).join(' '));
    const holes = boardHoles(b, v?.pegs[0] ?? [0, 0], -half * 4, t.y0 - half * 3, half * 4, t.y1 + half * 3);
    const hole = (p: Pt) => `<rect class="hole" x="${p[0] - b.hole / 2}" y="${p[1] - b.slot / 2}" width="${b.hole}" height="${b.slot}" rx="${b.hole / 2}"/>`;
    const edge = (y: number, id: string) =>
      `<line class="edge" x1="${-half * 0.96}" x2="${half * 0.96}" y1="${y}" y2="${y}"/>` +
      `<line class="grab" data-edge="${id}" x1="${-half * 4}" x2="${half * 4}" y1="${y}" y2="${y}"/>`;
    const dot = (cls: string, r: number) => (p: Pt) => `<circle class="${cls}" cx="${p[0]}" cy="${p[1]}" r="${r}"/>`;
    this.svg.innerHTML = `<g transform="scale(1,-1)">${holes.map(hole).join('')}
      ${v ? `<path class="plate" d="${path(v.plate)}"/>` : ''}
      <clipPath id="cut"><path d="${path([d.tool])}"/></clipPath>
      ${copies.map((x) => `<g transform="translate(${x} 0)"><g clip-path="url(#cut)"><image href="${d.photo.url}" width="${d.photo.w}" height="${d.photo.h}" preserveAspectRatio="none" transform="matrix(${d.photo.m.join(' ')})"/></g><path class="tool" d="${path([d.tool])}"/></g>`).join('')}
      ${v ? `<path class="walls" fill-rule="evenodd" d="${path(v.walls)}"/><path class="lips" fill-rule="evenodd" d="${path(v.lips)}"/>` : ''}
      ${v ? v.magnets.map(dot('mag', d.magnetR)).join('') + v.pegs.map(dot('peg', pegRadius(b))).join('') : ''}
      ${d.top === null ? '' : edge(d.top, 'top')}${edge(d.bottom, 'bottom')}</g>`;
  }
}
