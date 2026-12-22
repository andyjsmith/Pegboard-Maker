/** Front view of the holder on the pegboard, with the two draggable band edges. */
import { bounds, clamp, type Affine, type Pt } from './geometry';
import { sizes } from './units';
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

type Edge = 'top' | 'bottom';
const make = (tag: string, attrs: Record<string, string>, parent: Element): SVGElement => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent.append(e);
  return e;
};

export class WallView {
  onBand: (which: Edge, y: number) => void = () => {};
  private data: WallData | null = null;
  private drag: Edge | null = null;
  // The elements stay in place and only their numbers change, so the photo is decoded once and the lines keep the focus.
  private holes: SVGElement; private plate: SVGElement; private cut: SVGElement; private image: SVGElement; private outline: SVGElement;
  private copies: SVGElement; private walls: SVGElement; private lips: SVGElement; private dots: SVGElement;
  private edges: Record<Edge, { g: SVGElement; line: SVGElement; grab: SVGElement }>;

  constructor(private svg: SVGSVGElement) {
    const defs = make('defs', {}, svg), g = make('g', { transform: 'scale(1,-1)' }, svg);
    this.cut = make('path', {}, make('clipPath', { id: 'cut' }, defs));
    const tool = make('g', { id: 'tool' }, defs);
    this.image = make('image', { preserveAspectRatio: 'none' }, make('g', { 'clip-path': 'url(#cut)' }, tool));
    this.outline = make('path', { class: 'tool' }, tool);
    this.holes = make('g', {}, g);
    this.plate = make('path', { class: 'plate' }, g);
    this.copies = make('g', {}, g);
    this.walls = make('path', { class: 'walls', 'fill-rule': 'evenodd' }, g);
    this.lips = make('path', { class: 'lips', 'fill-rule': 'evenodd' }, g);
    this.dots = make('g', {}, g);
    const edge = (id: Edge, label: string) => {
      const box = make('g', {}, g), line = make('line', { class: 'edge' }, box);
      const grab = make('line', { class: 'grab', 'data-edge': id, role: 'slider', tabindex: '0', 'aria-label': label, 'aria-orientation': 'vertical' }, box);
      grab.addEventListener('keydown', (e) => {
        const dir = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
        if (!dir || !this.data) return;
        e.preventDefault();
        this.move(id, (id === 'top' ? this.data.top! : this.data.bottom) + dir * (e.shiftKey ? 5 : 0.5));
      });
      return { g: box, line, grab };
    };
    this.edges = { top: edge('top', 'Top of the holder'), bottom: edge('bottom', 'Height of the holder') };

    svg.addEventListener('pointerdown', (e) => {
      const id = (e.target as Element).getAttribute('data-edge');
      if (id !== 'top' && id !== 'bottom') return;
      this.drag = id;
      try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      e.preventDefault();
    });
    svg.addEventListener('pointermove', (e) => {
      const m = svg.getScreenCTM();
      if (this.drag && m) this.move(this.drag, -new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).y);
    });
    const end = () => { this.drag = null; };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
  }

  private move(which: Edge, y: number): void {
    if (!this.data) return;
    const b = bounds(this.data.tool);
    this.onBand(which, clamp(y, b.y0 - 12, b.y1 + 12));
  }

  /** Moves the yellow lines right away; the holder itself follows when it is ready. */
  setBand(bottom: number, top: number | null): void {
    if (!this.data) return;
    this.data = { ...this.data, bottom, top };
    const t = bounds(this.data.tool);
    for (const [id, y] of [['bottom', bottom], ['top', top]] as const) {
      const { g, line, grab } = this.edges[id];
      g.toggleAttribute('hidden', y === null);
      if (y === null) continue;
      for (const l of [line, grab]) { l.setAttribute('y1', String(y)); l.setAttribute('y2', String(y)); }
      grab.setAttribute('aria-valuemin', String(Math.round(t.y0 - 12))); grab.setAttribute('aria-valuemax', String(Math.round(t.y1 + 12)));
      grab.setAttribute('aria-valuenow', String(Math.round(y)));
      grab.setAttribute('aria-valuetext', `${sizes([y - t.y0], 1)} above the lower end of the tool`);
    }
  }

  render(d: WallData): void {
    this.data = d;
    const t = bounds(d.tool), m = 22, b = d.board, v = d.holder?.view;
    const copies = d.holder?.copies ?? [0], span = Math.max(...copies);
    const half = Math.max(t.x1, -t.x0, 45) + span + m;
    this.svg.setAttribute('viewBox', [-half, -t.y1 - m, half * 2, t.y1 - t.y0 + 2 * m].map((n) => n.toFixed(2)).join(' '));
    const holes = boardHoles(b, v?.pegs[0] ?? [0, 0], -half * 4, t.y0 - half * 3, half * 4, t.y1 + half * 3);
    this.holes.innerHTML = holes.map((p) => `<rect class="hole" x="${p[0] - b.hole / 2}" y="${p[1] - b.slot / 2}" width="${b.hole}" height="${b.slot}" rx="${b.hole / 2}"/>`).join('');
    const outline = path([d.tool]);
    this.cut.setAttribute('d', outline); this.outline.setAttribute('d', outline);
    if (this.image.getAttribute('href') !== d.photo.url) this.image.setAttribute('href', d.photo.url);
    this.image.setAttribute('width', String(d.photo.w)); this.image.setAttribute('height', String(d.photo.h));
    this.image.setAttribute('transform', `matrix(${d.photo.m.join(' ')})`);
    this.copies.innerHTML = copies.map((x) => `<use href="#tool" x="${x}"/>`).join('');
    this.plate.setAttribute('d', path(v?.plate ?? []));
    this.walls.setAttribute('d', path(v?.walls ?? []));
    this.lips.setAttribute('d', path(v?.lips ?? []));
    const dot = (cls: string, r: number) => (p: Pt) => `<circle class="${cls}" cx="${p[0]}" cy="${p[1]}" r="${r}"/>`;
    this.dots.innerHTML = v ? v.magnets.map(dot('mag', d.magnetR)).join('') + v.pegs.map(dot('peg', pegRadius(b))).join('') : '';
    for (const { line, grab } of Object.values(this.edges)) {
      line.setAttribute('x1', String(-half * 0.96)); line.setAttribute('x2', String(half * 0.96));
      grab.setAttribute('x1', String(-half * 4)); grab.setAttribute('x2', String(half * 4));
    }
    this.setBand(d.bottom, d.top);
  }
}
