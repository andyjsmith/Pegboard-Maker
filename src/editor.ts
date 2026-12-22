/** Photo canvas: pan/zoom, the scale line, and tracing the outline. Coordinates are photo pixels. */
import { bounds, dist, segDist, type Pt } from './geometry';
import { orderCorners } from './rectify';

export type Mode = 'scale' | 'corners' | 'edit' | 'draw' | 'lasso' | 'add' | 'remove';
type Drag =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'scale' | 'corner'; i: number; off: Pt }
  /** `kept`: the state before this drag is on the undo stack. */
  | { kind: 'point'; i: number; off: Pt; kept: boolean }
  /** Freehand line, in photo pixels: around the tool, or a brush stroke. */
  | { kind: 'path'; path: Pt[] };

const YELLOW = '#ffc400', DARK = '#10201a';

export class Editor {
  image: HTMLCanvasElement | null = null;
  scaleLine: [Pt, Pt] | null = null;
  scaleLabel = '';
  /** Corners of the card or sheet used to straighten the photo. */
  corners: Pt[] = [];
  points: Pt[] = [];
  closed = false;
  selected = -1;
  mode: Mode = 'scale';
  /** The outline, the scale line or the corners changed. */
  onChange: () => void = () => {};
  /** Only the selected point changed. */
  onSelect: () => void = () => {};
  onLasso: (path: Pt[]) => void = () => {};
  /** A brush stroke, with the brush's radius in photo pixels. */
  onBrush: (path: Pt[], radius: number) => void = () => {};
  /** Brush radius on screen, so zooming in makes it finer. */
  brush = 16;
  /** While set, a drag moves the photo in every mode. */
  panning = false;
  /** The line being worked on after it was drawn; stays visible until the outline is ready. */
  private pending: Pt[] | null = null;

  private ctx: CanvasRenderingContext2D;
  private z = 1;
  private ox = 0;
  private oy = 0;
  private drag: Drag | null = null;
  private cursor: Pt | null = null;
  private pointers = new Map<number, Pt>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  /** Takes back what the first finger placed when a second one turns the touch into a pinch. */
  private takeBack: (() => void) | null = null;
  private queued = false;
  private needsFit = true;

  constructor(private cv: HTMLCanvasElement) {
    this.ctx = cv.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(cv);
    cv.addEventListener('pointerdown', (e) => this.down(e));
    cv.addEventListener('pointermove', (e) => this.move(e));
    cv.addEventListener('pointerup', (e) => this.up(e));
    cv.addEventListener('pointercancel', (e) => this.up(e));
    cv.addEventListener('pointerleave', () => { if (!this.drag) { this.cursor = null; this.draw(); } });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const i = this.hitPoint(this.local(e), 12);
      if (this.mode === 'edit' && i >= 0) this.remove(i);
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(this.local(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    }, { passive: false });
  }

  load(image: HTMLCanvasElement): void {
    this.image = image;
    this.scaleLine = null; this.points = []; this.closed = false; this.selected = -1; this.corners = []; this.pending = null; this.undoStack = []; this.redoStack = [];
    this.needsFit = true;
    this.fit();
  }

  setMode(m: Mode): void {
    this.mode = m; this.selected = -1; this.drag = null; this.pending = null;
    if (this.needsFit) this.resize(); // loaded while hidden
    this.settle();
  }

  fit(): void {
    const { clientWidth: w, clientHeight: h } = this.cv;
    if (!this.image || !w) return;
    this.needsFit = false;
    this.z = Math.min((w - 40) / this.image.width, (h - 40) / this.image.height);
    this.ox = (w - this.image.width * this.z) / 2;
    this.oy = (h - this.image.height * this.z) / 2;
    this.draw();
  }

  zoom(f: number): void { this.zoomAt([this.cv.clientWidth / 2, this.cv.clientHeight / 2], f); }

  setOutline(p: Pt[]): void {
    this.snapshot();
    this.points = p; this.closed = true; this.selected = -1;
    this.onChange(); this.draw();
  }

  clear(): void {
    if (!this.points.length) return;
    this.snapshot();
    this.points = []; this.closed = false; this.selected = -1;
    this.onChange(); this.draw();
  }

  undo(): void { this.swap(this.undoStack, this.redoStack); }
  redo(): void { this.swap(this.redoStack, this.undoStack); }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  private state(): string { return JSON.stringify({ p: this.points, c: this.closed }); }
  private swap(from: string[], to: string[]): void {
    const s = from.pop();
    if (!s) return;
    to.push(this.state());
    const o = JSON.parse(s) as { p: Pt[]; c: boolean };
    this.points = o.p; this.closed = o.c; this.selected = -1; this.drag = null;
    this.onChange(); this.draw();
  }

  removeSelected(): void { if (this.selected >= 0) this.remove(this.selected); }

  finish(): void {
    if (this.mode !== 'draw' || this.closed || this.points.length < 3) return;
    this.snapshot();
    this.closed = true;
    this.onChange(); this.draw();
  }

  private remove(i: number): void {
    if (this.closed && this.points.length <= 3) return;
    this.snapshot();
    this.points = this.points.filter((_, j) => j !== i);
    this.selected = -1;
    this.onChange(); this.draw();
  }
  private snapshot(): void {
    this.undoStack.push(this.state());
    this.redoStack = [];
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  private local(e: MouseEvent): Pt {
    const r = this.cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  private toImg(p: Pt): Pt { return [(p[0] - this.ox) / this.z, (p[1] - this.oy) / this.z]; }
  private toScr(p: Pt): Pt { return [p[0] * this.z + this.ox, p[1] * this.z + this.oy]; }
  private clampImg(p: Pt): Pt {
    return [Math.max(0, Math.min(this.image!.width, p[0])), Math.max(0, Math.min(this.image!.height, p[1]))];
  }
  private zoomAt(at: Pt, f: number): void {
    const z = Math.max(0.02, Math.min(40, this.z * f)), k = z / this.z;
    this.ox = at[0] - (at[0] - this.ox) * k;
    this.oy = at[1] - (at[1] - this.oy) * k;
    this.z = z;
    this.draw();
  }
  private get brushing(): boolean { return this.mode === 'add' || this.mode === 'remove'; }
  /** The drawn line has been dealt with. */
  settle(): void { this.pending = null; this.cv.style.cursor = this.brushing ? 'none' : this.mode === 'edit' ? 'default' : 'crosshair'; this.draw(); }
  private hitPoint(s: Pt, r: number, list = this.points): number {
    let best = -1, bd = r;
    list.forEach((p, i) => { const d = dist(this.toScr(p), s); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  private hitEdge(s: Pt): number {
    let best = -1, bd = 9;
    const n = this.points.length;
    for (let i = 0; i < (this.closed ? n : n - 1); i++) {
      const d = segDist(s, this.toScr(this.points[i]!), this.toScr(this.points[(i + 1) % n]!));
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  private down(e: PointerEvent): void {
    if (!this.image || e.button === 2) return;
    try { this.cv.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const s = this.local(e), p = this.clampImg(this.toImg(s)), r = e.pointerType === 'touch' ? 24 : 12;
    this.pointers.set(e.pointerId, s);
    if (this.pointers.size === 2) { this.drag = null; this.takeBack?.(); this.takeBack = null; return; }
    this.takeBack = null;
    this.cursor = s;
    const pan: Drag = { kind: 'pan', x: s[0], y: s[1] };
    /** Keeps a point where it is when it is not grabbed dead centre. */
    const off = (q: Pt): Pt => { const t = this.toScr(q); return [t[0] - s[0], t[1] - s[1]]; };
    if (e.button === 1 || this.panning) this.drag = pan;
    else if (this.pending) this.drag = null; // still busy with the last line
    else if (this.mode === 'scale') {
      const hit = this.scaleLine ? this.hitPoint(s, r + 4, this.scaleLine) : -1;
      if (hit >= 0) this.drag = { kind: 'scale', i: hit, off: off(this.scaleLine![hit]!) };
      else if (this.scaleLine) this.drag = pan;
      else { this.scaleLine = [p, p]; this.drag = { kind: 'scale', i: 1, off: [0, 0] }; this.takeBack = () => { this.scaleLine = null; this.onChange(); }; }
    } else if (this.mode === 'corners') {
      const hit = this.hitPoint(s, r + 4, this.corners);
      if (hit >= 0) this.drag = { kind: 'corner', i: hit, off: off(this.corners[hit]!) };
      else if (this.corners.length === 4) this.drag = pan;
      else { this.corners = [...this.corners, p]; this.drag = { kind: 'corner', i: this.corners.length - 1, off: [0, 0] }; this.takeBack = () => { this.corners = this.corners.slice(0, -1); this.onChange(); }; this.onChange(); }
    } else if (this.mode === 'lasso' || this.brushing) this.drag = { kind: 'path', path: [p] };
    else if (this.mode === 'draw' && !this.closed) {
      if (this.points.length >= 3 && dist(this.toScr(this.points[0]!), s) < r) this.finish();
      else {
        this.snapshot();
        this.points = [...this.points, p];
        this.drag = { kind: 'point', i: this.points.length - 1, off: [0, 0], kept: true };
        this.takeBack = () => { this.undo(); this.redoStack = []; };
        this.onChange();
      }
    } else {
      const i = this.hitPoint(s, r), edge = i < 0 ? this.hitEdge(s) : -1;
      if (i >= 0) { this.selected = i; this.drag = { kind: 'point', i, off: off(this.points[i]!), kept: false }; }
      else if (edge >= 0) {
        this.snapshot();
        this.points = [...this.points.slice(0, edge + 1), p, ...this.points.slice(edge + 1)];
        this.takeBack = () => { this.undo(); this.redoStack = []; };
        this.selected = edge + 1; this.drag = { kind: 'point', i: edge + 1, off: [0, 0], kept: true };
        this.onChange();
      } else { this.selected = -1; this.drag = pan; }
      this.onSelect();
    }
    this.draw();
  }

  private move(e: PointerEvent): void {
    if (!this.image) return;
    const s = this.local(e), prev = this.pointers.get(e.pointerId);
    if (prev && this.pointers.size === 2) {
      const other = [...this.pointers].find(([id]) => id !== e.pointerId)![1];
      this.ox += (s[0] - prev[0]) / 2; this.oy += (s[1] - prev[1]) / 2;
      this.pointers.set(e.pointerId, s);
      this.zoomAt([(s[0] + other[0]) / 2, (s[1] + other[1]) / 2], dist(s, other) / Math.max(1, dist(prev, other)));
      return;
    }
    if (prev) this.pointers.set(e.pointerId, s);
    this.cursor = s;
    const d = this.drag, off: Pt = d && 'off' in d ? d.off : [0, 0], p = this.clampImg(this.toImg([s[0] + off[0], s[1] + off[1]]));
    if (d?.kind === 'pan') { this.ox += s[0] - d.x; this.oy += s[1] - d.y; d.x = s[0]; d.y = s[1]; }
    else if (d?.kind === 'scale') { this.scaleLine![d.i as 0 | 1] = p; this.onChange(); }
    else if (d?.kind === 'corner') { this.corners[d.i] = p; this.onChange(); }
    else if (d?.kind === 'point') {
      if (!d.kept) { this.snapshot(); d.kept = true; }
      this.points[d.i] = p;
      this.onChange();
    }
    else if (d?.kind === 'path' && dist(d.path[d.path.length - 1]!, p) * this.z > 2) d.path.push(p);
    this.draw();
  }

  private up(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    const d = this.drag;
    this.drag = null;
    if (d?.kind === 'path') {
      const b = bounds(d.path), big = Math.min(b.x1 - b.x0, b.y1 - b.y0) * this.z > 8;
      if (this.brushing || big) {
        this.pending = d.path;
        this.cv.style.cursor = 'progress';
        if (this.brushing) this.onBrush(d.path, this.brush / this.z); else this.onLasso(d.path);
      }
    }
    if (d?.kind === 'scale' && this.scaleLine && dist(...this.scaleLine) * this.z < 8) { this.scaleLine = null; this.onChange(); }
    this.draw();
  }

  private resize(): void {
    const r = window.devicePixelRatio || 1, { clientWidth: w, clientHeight: h } = this.cv;
    if (!w || !h) return;
    this.cv.width = Math.round(w * r); this.cv.height = Math.round(h * r);
    if (this.needsFit) this.fit(); else this.draw();
  }

  draw(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.paint(); });
  }

  private scene(c: CanvasRenderingContext2D, plain = false, lw = 1): void {
    const img = this.image!;
    c.imageSmoothingEnabled = this.z < 4;
    c.drawImage(img, this.ox, this.oy, img.width * this.z, img.height * this.z);
    if (this.points.length && this.mode !== 'scale' && this.mode !== 'corners') {
      const s = this.points.map((p) => this.toScr(p));
      c.beginPath();
      s.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
      if (this.closed) { c.closePath(); c.fillStyle = 'rgba(255,196,0,.12)'; c.fill(); }
      else if (this.cursor && this.mode === 'draw' && !this.drag) c.lineTo(...this.cursor);
      c.lineJoin = 'round';
      c.lineWidth = 4 * lw; c.strokeStyle = 'rgba(16,32,26,.7)'; c.stroke();
      c.lineWidth = 2 * lw; c.strokeStyle = YELLOW; c.stroke();
      // Small dots where they are crowded, so they do not hide the line; they grow when you zoom in.
      const apart = s.reduce((t, p, i) => t + dist(p, s[(i + 1) % s.length]!), 0) / s.length, dot = Math.max(1.8, Math.min(4.5, apart / 6));
      if (!plain && !this.brushing) s.forEach((p, i) => {
        c.beginPath(); c.arc(p[0], p[1], i === this.selected ? 7 : dot, 0, 7);
        c.fillStyle = i === this.selected ? '#ff5a1f' : '#fff'; c.fill();
        c.lineWidth = Math.min(1.5, dot / 3) * lw; c.strokeStyle = DARK; c.stroke();
      });
    }
    if (this.corners.length && this.mode === 'corners') {
      const s = (orderCorners(this.corners) ?? this.corners).map((q) => this.toScr(q));
      c.beginPath();
      s.forEach((q, i) => (i ? c.lineTo(...q) : c.moveTo(...q)));
      if (s.length === 4) { c.closePath(); c.fillStyle = 'rgba(255,196,0,.18)'; c.fill(); }
      c.lineWidth = 4 * lw; c.strokeStyle = 'rgba(16,32,26,.7)'; c.stroke();
      c.lineWidth = 2 * lw; c.strokeStyle = YELLOW; c.stroke();
      if (!plain) for (const q of s) { c.beginPath(); c.arc(q[0], q[1], 8, 0, 7); c.strokeStyle = '#fff'; c.stroke(); }
    }
    if (this.scaleLine && this.mode === 'scale') {
      const [a, b] = this.scaleLine.map((p) => this.toScr(p)) as [Pt, Pt];
      const L = dist(a, b) || 1, nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      c.beginPath(); c.moveTo(...a); c.lineTo(...b);
      for (const q of [a, b]) { c.moveTo(q[0] + nx * 14, q[1] + ny * 14); c.lineTo(q[0] - nx * 14, q[1] - ny * 14); }
      c.lineWidth = 5 * lw; c.strokeStyle = 'rgba(16,32,26,.75)'; c.stroke();
      c.lineWidth = 2 * lw; c.strokeStyle = YELLOW; c.stroke();
      if (!plain) {
        for (const q of [a, b]) { c.beginPath(); c.arc(q[0], q[1], 8, 0, 7); c.lineWidth = 2 * lw; c.strokeStyle = '#fff'; c.stroke(); }
        if (this.scaleLabel && L > 60) {
          const m: Pt = [(a[0] + b[0]) / 2 + nx * 26, (a[1] + b[1]) / 2 + ny * 26];
          c.font = '600 14px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
          const w = c.measureText(this.scaleLabel).width + 16;
          c.fillStyle = DARK; c.fillRect(m[0] - w / 2, m[1] - 12, w, 24);
          c.fillStyle = YELLOW; c.fillText(this.scaleLabel, m[0], m[1] + 1);
        }
      }
    }
  }

  private paint(): void {
    const c = this.ctx, r = window.devicePixelRatio || 1, w = this.cv.clientWidth, h = this.cv.clientHeight;
    c.setTransform(r, 0, 0, r, 0, 0);
    c.clearRect(0, 0, w, h);
    if (!this.image) return;
    this.scene(c);
    const path = this.drag?.kind === 'path' ? this.drag.path : this.pending;
    if (path) {
      c.beginPath();
      path.forEach((q, i) => (i ? c.lineTo(...this.toScr(q)) : c.moveTo(...this.toScr(q))));
      c.lineJoin = c.lineCap = 'round';
      if (this.brushing) {
        if (path.length === 1) c.lineTo(...this.toScr(path[0]!));
        c.lineWidth = 2 * this.brush; c.strokeStyle = this.mode === 'add' ? 'rgba(40,190,110,.5)' : 'rgba(230,60,40,.5)'; c.stroke();
      } else {
        c.lineWidth = 4; c.strokeStyle = 'rgba(16,32,26,.6)'; c.stroke();
        c.lineWidth = 2; c.strokeStyle = '#fff'; c.stroke();
        const s = this.toScr(path[0]!), t = this.toScr(path[path.length - 1]!); // where it will close
        c.beginPath(); c.moveTo(...t); c.lineTo(...s); c.setLineDash([5, 5]); c.stroke(); c.setLineDash([]);
      }
      c.lineCap = 'butt';
    }
    if (this.brushing && this.cursor && !this.panning && !this.pending) {
      c.beginPath(); c.arc(...this.cursor, this.brush, 0, 7);
      c.lineWidth = 3; c.strokeStyle = 'rgba(16,32,26,.6)'; c.stroke();
      c.lineWidth = 1.5; c.strokeStyle = this.mode === 'add' ? '#5ff0a0' : '#ff8a70'; c.stroke();
    }
    // Magnifier while placing something precisely.
    const d = this.drag;
    if (this.cursor && d && 'off' in d) {
      const R = 70, Z = 4, s: Pt = [this.cursor[0] + d.off[0], this.cursor[1] + d.off[1]];
      const left = s[0] < 2 * R + 60 && s[1] < 2 * R + 60;
      const cx = left ? w - R - 16 : R + 16, cy = R + 16;
      c.save();
      c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
      c.fillStyle = DARK; c.fillRect(cx - R, cy - R, 2 * R, 2 * R);
      c.translate(cx - s[0] * Z, cy - s[1] * Z); c.scale(Z, Z);
      this.scene(c, true, 1 / Z);
      c.restore();
      c.beginPath(); c.arc(cx, cy, R, 0, 7); c.lineWidth = 3; c.strokeStyle = '#fff'; c.stroke();
      c.beginPath(); c.moveTo(cx - 9, cy); c.lineTo(cx + 9, cy); c.moveTo(cx, cy - 9); c.lineTo(cx, cy + 9);
      c.lineWidth = 1; c.strokeStyle = '#ff5a1f'; c.stroke();
    }
  }
}
