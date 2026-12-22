import './style.css';
import { Editor, type Mode } from './editor';
import { Engine } from './engine';
import { button, choice, el, hint, num, redraw, section, text, tick } from './form';
import { apply, bounds, clamp, findCrotch, dist, hangRotation, longest, normDeg, photoToWall, selfIntersects, smoothRing, suggestBand, suggestGrab, type Affine, type Pt } from './geometry';
import { bandLimits, reachesOut, type Holder, type Params, type Style } from './holder';
import { textOutline } from './label';
import { BOARDS, type Board, type BoardId } from './pegs';
import { Preview } from './preview';
import { orderCorners, project, straighten, warp } from './rectify';
import { SAMPLE_RULER, samplePhoto } from './sample';
import { remember, remembered, STYLES, upgrade, type Settings } from './settings';
import { mergeMeshes, toSTL } from './stl';
import { keep, kept } from './store';
import { to3MF } from './threemf';
import { traceArea, type TraceJob } from './trace';
import TraceWorker from './trace.worker?worker&inline';
import { getUnit, parseLength, PER, setUnit, sizes, toShown, type Unit } from './units';
import { WallView } from './wall';

type Step = 'photo' | 'scale' | 'trace' | 'design';
type Band = { bottom: number; top: number };

const $ = <T extends Element = HTMLElement>(q: string): T => {
  const e = document.querySelector<T>(q);
  if (!e) throw new Error(`Missing ${q}`);
  return e;
};
const all = <T extends HTMLElement = HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const lenInput = $<HTMLInputElement>('#len'), unitInput = $<HTMLSelectElement>('#unit'), realInput = $<HTMLInputElement>('#real');

// ---------- state ----------
let set: Settings = remembered();
let step: Step = 'photo';
/** A new outline: pick the holder style that suits it. */
let pickStyle = true;
/** null means "work it out from the outline". */
let rotation: number | null = null;
let mirror = false;
let band: Band | null = null;
/** Real length of the scale line; 0 when not entered yet. */
let lenMm = 0;
let photoUrl = '';
/** The line last drawn around the tool, so the sliders can try again. */
let lastLasso: Pt[] | null = null;
let scaleBy: 'scale' | 'corners' = 'scale';
/** The photo before it was straightened. */
let original: { image: HTMLCanvasElement; corners: Pt[] } | null = null;
let sheet = 'card';
const customSheet = { long: 200, short: 100 };
let current: { holder: Holder; tool: Pt[]; params: Params } | null = null;

const editor = new Editor($<HTMLCanvasElement>('#photo'));
const wall = new WallView($<SVGSVGElement>('#wall'));
const engine = new Engine();
let preview: Preview | null = null;

function mmPerPx(): number | null {
  const l = editor.scaleLine;
  return l && lenMm > 0 && dist(...l) > 1 ? lenMm / dist(...l) : null;
}
const ready: Record<Step, () => boolean> = {
  photo: () => true,
  scale: () => !!editor.image,
  trace: () => mmPerPx() !== null,
  design: () => mmPerPx() !== null && editor.closed && editor.points.length > 2,
};

/** Sets the length of the scale line, shown in the chosen unit. */
function showLength(mm: number, per = PER[getUnit()]): void {
  lenMm = mm;
  unitInput.value = String(per);
  lenInput.placeholder = per === PER.in ? 'e.g. 5 7/8' : 'e.g. 100';
  lenInput.value = mm > 0 ? String(toShown(mm, per)) : '';
}
/** Changes how sizes are shown. The sizes themselves stay the same. */
function useUnit(u: Unit): void {
  setUnit(u);
  all('[data-unit]').forEach((b) => {
    b.classList.toggle('on', b.dataset.unit === u);
    b.setAttribute('aria-pressed', String(b.dataset.unit === u));
  });
  $('#realUnit').textContent = u;
  renderSheet();
  try { localStorage.setItem('holder-unit', u); } catch { /* private mode */ }
}

let toastTimer = 0;
function toast(msg: string): void {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 5500);
}

// ---------- steps ----------
function go(s: Step): void {
  if (!ready[s]()) return;
  step = s;
  $('#main').dataset.step = s;
  all('[data-panel]').forEach((e) => { e.hidden = e.dataset.panel !== s; });
  $('#drop').hidden = s !== 'photo';
  $('#photo').hidden = s !== 'scale' && s !== 'trace';
  $('#zoom').hidden = $('#photo').hidden;
  $('#design').hidden = s !== 'design';
  if (s === 'scale') setScaleBy(scaleBy);
  if (s === 'trace') setMode(editor.closed ? 'edit' : 'lasso');
  if (s === 'design') { renderFields(); flushRebuild(); }
  refresh();
}

function refresh(): void {
  for (const b of all<HTMLButtonElement>('[data-go]')) {
    const s = b.dataset.go as Step;
    b.disabled = !ready[s]();
    if (!b.closest('nav')) continue;
    if (s === step) b.setAttribute('aria-current', 'step');
    else b.removeAttribute('aria-current');
  }
  const off = (id: string, v: boolean) => { $<HTMLButtonElement>(id).disabled = v; };
  off('#save', !editor.image);
  off('#redoLine', !editor.scaleLine);
  off('#undo', !editor.canUndo);
  off('#redo', !editor.canRedo);
  off('#delPt', editor.selected < 0);
  off('#clear', !editor.points.length);
  for (const id of ['edit', 'add', 'remove']) off(`[data-mode=${id}]`, !editor.closed);
  off('#straighten', !orderCorners(editor.corners));
  off('#redoCorners', !editor.corners.length);
  $('#redoLine').hidden = scaleBy === 'corners';
  $('#unstraighten').hidden = !original;
  const k = mmPerPx(), n = editor.corners.length;
  editor.scaleLabel = k ? `${lenInput.value} ${unitInput.selectedOptions[0]!.text}` : '';
  $('#scaleInfo').textContent = scaleBy === 'corners'
    ? (n < 4 ? `${n} of 4 corners placed.` : orderCorners(editor.corners) ? 'Drag the corners until they fit, then straighten the photo.' : 'These corners do not form a rectangle. Drag them into place.')
    : !editor.scaleLine ? 'No line yet. Drag one on the photo.'
    : k ? `The photo shows about ${sizes([editor.image!.width * k, editor.image!.height * k])}.`
    : lenInput.value.trim() ? 'That length is not clear yet. Use a number like 5.875 or 5 7/8.' : 'Now enter the length.';
  const info = $('#traceInfo');
  $('#measured').hidden = !(editor.closed && k);
  if (editor.closed && k) {
    const b = bounds(editor.points);
    info.textContent = selfIntersects(editor.points) ? 'The outline crosses itself. Untangle it before you continue.'
      : `Outline: ${sizes([(b.x1 - b.x0) * k, (b.y1 - b.y0) * k])} as photographed.`;
    realInput.placeholder = String(toShown(Math.round(longest(editor.points) * k * 10) / 10));
  } else {
    info.textContent = editor.points.length ? `${editor.points.length} points so far.` : '';
  }
  autosave();
}

const HELP: Record<Mode, string> = {
  scale: '', corners: '',
  lasso: 'Draw loosely around the tool, close to it but not touching. The outline then snaps to its edges.',
  add: 'Paint over a part of the tool that was missed. The outline runs on to the nearest edge.',
  remove: 'Paint over something that is not the tool, such as a shadow.',
  draw: 'Click around the edge of the tool. Click the first point, or press Enter, to close the outline.',
  edit: 'Drag points to move them. Click on the line to add one. Right-click or press Delete to remove one.',
};
function setMode(m: Mode): void {
  if (m === 'draw' && editor.closed) editor.clear();
  editor.setMode(m);
  all('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#modeHelp').textContent = HELP[m];
  $('#autoOpts').hidden = !lastLasso || (m !== 'lasso' && m !== 'edit');
  $('#brushOpts').hidden = m !== 'add' && m !== 'remove';
  refresh();
}

// ---------- photo ----------
async function loadFile(f: File): Promise<void> {
  if (f.name.endsWith('.json') || f.type === 'application/json') {
    try { await openProject(await f.text()); } catch { toast('That file is not a saved holder project.'); }
    return;
  }
  try {
    const bmp = await createImageBitmap(f);
    const s = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
    const c = el('canvas', { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    usePhoto(c, f.name.replace(/\.[^.]+$/, ''));
  } catch {
    toast(/hei[cf]/i.test(f.name + f.type) ? 'This browser cannot read HEIC photos. Export it as JPEG first.' : 'That file could not be read as an image.');
  }
}
function usePhoto(c: HTMLCanvasElement, name: string): void {
  showPhoto(c);
  mirror = false; lastLasso = null; original = null; scaleBy = 'scale';
  set.name = name;
  pickStyle = true;
  $('#resume').hidden = true;
  go('scale');
}
/** Puts a picture on the canvas, without a scale or an outline. */
function showPhoto(c: HTMLCanvasElement): void {
  traceId++; // forget a trace that is still running
  editor.load(c);
  wasClosed = false;
  photoUrl = c.toDataURL('image/jpeg', 0.88);
  rotation = null; band = null; current = null;
  showLength(0);
}

// ---------- scale ----------
const SHEETS: Record<string, [name: string, long: number, short: number]> = {
  card: ['Bank card', 85.6, 53.98], a4: ['A4 paper', 297, 210], letter: ['Letter paper', 279.4, 215.9], a5: ['A5 paper', 210, 148],
};
function setScaleBy(m: 'scale' | 'corners'): void {
  scaleBy = m;
  editor.setMode(m);
  all('[data-scale]').forEach((b) => b.classList.toggle('on', b.dataset.scale === m));
  $('#byLine').hidden = m !== 'scale';
  $('#byCorners').hidden = m !== 'corners';
  refresh();
}
function renderSheet(): void {
  redraw($('#sheet'), [
    choice('What is it?', [...Object.entries(SHEETS).map(([id, [name]]): [string, string] => [id, name]), ['custom', 'Another rectangle']], sheet, (v) => { sheet = v; renderSheet(); }),
    ...(sheet === 'custom' ? [num('Long side', () => customSheet.long, (v) => { customSheet.long = v; }, 10, 2000, 1), num('Short side', () => customSheet.short, (v) => { customSheet.short = v; }, 10, 2000, 1)] : []),
  ]);
}
function straightenPhoto(): void {
  const img = editor.image;
  if (!img) return;
  const [, a, b] = SHEETS[sheet] ?? ['', customSheet.long, customSheet.short], long = Math.max(a, b), short = Math.min(a, b);
  const s = straighten(editor.corners, long, short, img.width, img.height);
  if (!s) { toast('These corners do not form a rectangle. Drag them into place.'); return; }
  const c = el('canvas', { width: s.width, height: s.height });
  c.getContext('2d')!.putImageData(new ImageData(warp(img.getContext('2d')!.getImageData(0, 0, img.width, img.height), s), s.width, s.height), 0, 0);
  const points = editor.points.map((p) => project(s.forward, p)), closed = editor.closed;
  original ??= { image: img, corners: editor.corners };
  showPhoto(c);
  editor.points = points; editor.closed = wasClosed = closed;
  editor.scaleLine = s.line;
  lastLasso = null;
  showLength(long);
  setScaleBy('scale');
  toast('Photo straightened, and the scale is set. Next, trace the tool.');
}
function unstraighten(): void {
  if (!original) return;
  const { image, corners } = original;
  original = null; lastLasso = null;
  showPhoto(image);
  editor.corners = corners;
  setScaleBy('corners');
}
/** Adjusts the scale so that the outline is as long as the real tool. */
function useRealLength(): void {
  const k = mmPerPx(), mm = parseLength(realInput.value) * PER[getUnit()];
  realInput.value = '';
  if (!k || !(mm > 0)) return;
  const f = mm / (longest(editor.points) * k), pct = Math.round((f - 1) * 1000) / 10;
  if (f < 0.6 || f > 1.6) { toast('That is far from what the scale line says. Check the scale first.'); return; }
  showLength(lenMm * f, Number(unitInput.value));
  rescaled();
  toast(pct === 0 ? 'That matches the photo.' : `Everything is now ${Math.abs(pct)}% ${pct > 0 ? 'larger' : 'smaller'}, to match the real tool.${Math.abs(pct) > 6 ? ' That is a lot, so check the scale line too.' : ''}`);
}

// ---------- tracing ----------
const tracer = new TraceWorker();
let traceId = 0;
let traced: ((ring: Pt[] | null) => void) | null = null;
tracer.onmessage = ({ data }: MessageEvent<{ id: number; ring?: Pt[] | null; error?: string }>) => {
  if (data.id !== traceId) return; // the photo or the line has changed since
  editor.settle();
  traced?.(data.ring ?? null);
};
tracer.onerror = () => { editor.settle(); toast('Tracing stopped working. Reload the page, or draw the outline by hand.'); };

type Work = { kind: 'lasso'; lasso: Pt[] } | { kind: 'brush'; stroke: Pt[]; radius: number; add: boolean };
/** Hands the part of the photo around the tool to the tracer; `done` gets the outline in photo pixels. */
function trace(work: Work, done: (ring: Pt[] | null) => void): void {
  const img = editor.image;
  if (!img) return;
  const a = traceArea(work.kind === 'lasso' ? work.lasso : [...editor.points, ...work.stroke], img.width, img.height);
  const c = el('canvas', { width: Math.max(1, Math.round(a.w * a.k)), height: Math.max(1, Math.round(a.h * a.k)) });
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, a.x, a.y, a.w, a.h, 0, 0, c.width, c.height);
  const sx = c.width / a.w, sy = c.height / a.h, to = (p: Pt): Pt => [(p[0] - a.x) * sx, (p[1] - a.y) * sy];
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  const base = { px: { data, width, height }, opt: { reach: Number($<HTMLInputElement>('#sens').value), shadow: Number($<HTMLInputElement>('#shadow').value) } };
  const job: TraceJob = work.kind === 'lasso' ? { ...base, kind: 'lasso', lasso: work.lasso.map(to) }
    : { ...base, kind: 'brush', outline: editor.points.map(to), stroke: work.stroke.map(to), radius: work.radius * sx, add: work.add };
  traced = (ring) => done(ring && ring.map(([u, v]): Pt => [clamp(u / sx + a.x, 0, img.width), clamp(v / sy + a.y, 0, img.height)]));
  tracer.postMessage({ ...job, id: ++traceId }, [data.buffer]);
}
function runLasso(): void {
  if (!lastLasso) return;
  trace({ kind: 'lasso', lasso: lastLasso }, (ring) => {
    if (!ring) { toast('Nothing stands out inside that line. Draw it a little wider, or draw the outline by hand.'); return; }
    rotation = null; band = null; pickStyle = true;
    editor.setOutline(ring);
    if (step === 'trace') setMode('edit');
  });
}
function runBrush(stroke: Pt[], radius: number): void {
  trace({ kind: 'brush', stroke, radius, add: editor.mode === 'add' }, (ring) => {
    if (ring) editor.setOutline(ring);
    else toast('That would remove the whole outline.');
  });
}

// ---------- design ----------
/** The chosen board, with the thickness you measured if it differs from the usual one. */
const board = (): Board => {
  if (set.boardId === 'custom') return set.custom;
  const b = BOARDS[set.boardId].board, t = set.thick[set.boardId];
  return t && t > 0 ? { ...b, thickness: t } : b;
};

/** Top of a V between handles that open downwards (head up), or null. */
const vDown = (tool: Pt[], gap: number) => findCrotch(tool, gap);
/** Bottom of a V between handles that open upwards (head down), or null. */
const vUp = (tool: Pt[], gap: number) => { const y = findCrotch(tool.map(([x, y]): Pt => [x, -y]), gap); return y === null ? null : -y; };

/** A mirrored tool needs the opposite turn to hang straight. */
const autoRotation = (): number => hangRotation(editor.points) * (mirror ? -1 : 1);

async function rebuild(): Promise<void> {
  const k = mmPerPx();
  if (step !== 'design' || !k) return;
  rotation ??= autoRotation();
  const m = photoToWall(editor.points, k, rotation, mirror);
  const tool = smoothRing(editor.points.map((p) => apply(m, p)), set.smooth);
  if (!band) {
    const [bottom, top] = bandLimits(tool), grab = suggestGrab(tool);
    if (pickStyle) {
      const tb = bounds(tool), long = tb.y1 - tb.y0 > 5 * (tb.x1 - tb.x0);
      // Handles that part, like pliers: one hook up between them, with guards beside them because
      // the head is heavy. A shoulder: hooks either side. Long and thin with nothing to hang by: a sleeve.
      const handles = grab.ledge < 8 && (vDown(tool, 10) !== null || vUp(tool, 10) !== null);
      set.style = handles || grab.ledge >= 8 ? 'hooks' : long && grab.ledge < 3 ? 'sleeve' : 'loop';
      set.hookAt = handles ? 'guarded' : 'outside';
      if (set.style === 'sleeve') set.section = 'round';
      set.magnets = 0; renderFields();
    }
    const tb = bounds(tool), gapW = set.armWidth + 2 * set.clearance + 2;
    if (set.style === 'hooks' && set.hookAt !== 'outside' && vDown(tool, gapW) === null && vUp(tool, gapW) !== null) {
      // One hook between the handles needs the head on top.
      rotation = normDeg(rotation + 180); band = null; renderFields(); return rebuild();
    }
    const crotch = set.style === 'hooks' && set.hookAt !== 'outside' ? vDown(tool, gapW) : null;
    band = set.style === 'hooks' ? { bottom: crotch === null ? grab.y : crotch - 3, top }
      : set.style === 'sleeve' ? { bottom, top: tb.y0 + 0.55 * (tb.y1 - tb.y0) } : set.style === 'tray' ? { bottom, top } : suggestBand(tool, set.style === 'loop' ? 28 : 70);
  }
  pickStyle = false;
  const params: Params = {
    ...set, label: reachesOut(set.style) ? textOutline(set.text) : null, board: board(), bandBottom: band.bottom, bandTop: band.top,
    bed: [set.bedX, set.bedY, set.bedZ],
  };
  // Without an earlier holder there is nothing to look at yet, so show the tool on its own.
  if (!current) { showWall(tool, null, params, m); say(['Building the holder…']); }
  busy(true);
  let holder: Holder | null = null, problem = '';
  try {
    holder = await engine.holder(tool, params);
    if (!holder) return; // a newer one is on its way
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  busy(false);
  current = holder ? { holder, tool, params } : null;
  say(holder ? holder.warnings : [problem]);
  for (const id of ['#save3mf', '#stl']) $<HTMLButtonElement>(id).disabled = !holder;
  $('#stats').textContent = holder
    ? `${sizes(holder.printSize.map((v) => Math.ceil(v)))} on the bed, at most ${Math.round(holder.volumeCm3 * 1.24)} g of PLA. ${printAdvice(holder, params)}${stepNote(holder)}`
    : '';
  showWall(tool, holder, params, m);
  showPreview();
}
const say = (msgs: string[]) => $('#warn').replaceChildren(...msgs.map((textContent) => el('li', { textContent })));
function showWall(tool: Pt[], holder: Holder | null, params: Params, m: Affine): void {
  if (!band || !editor.image) return;
  wall.render({
    tool, holder, board: params.board, ...lines(), magnetR: params.magnetDia / 2,
    photo: { url: photoUrl, w: editor.image.width, h: editor.image.height, m },
  });
}
/** Heights of the yellow lines. Hooks and sleeves have only one. */
function lines(): { bottom: number; top: number | null } {
  const b = band!;
  return { bottom: set.style === 'sleeve' ? b.top : b.bottom, top: set.style === 'hooks' || set.style === 'sleeve' ? null : b.top };
}
let busyTimer = 0;
function busy(on: boolean): void {
  if (!on) { clearTimeout(busyTimer); busyTimer = 0; $('#busy').hidden = true; }
  else busyTimer ||= window.setTimeout(() => { $('#busy').hidden = false; }, 300);
}
/** Points out uneven hooks: usually a wobbly outline or a slightly tilted tool. */
function stepNote(h: Holder): string {
  const d = Math.abs(h.hookStep);
  if (set.level || d < 0.3) return '';
  return ` The ${h.hookStep > 0 ? 'right' : 'left'} hook sits ${sizes([d], 1)} higher. Tick Level hooks to even them out.`;
}
function printAdvice(h: Holder, p: Params): string {
  if (p.mount === 'fused') return 'Turn on supports for the hooks.';
  if (p.mount === 'separate') return `No supports needed. Press the ${h.pegCount} pegs into the back with a drop of glue, hooks in the top row.`;
  return 'No supports needed.';
}
function showPreview(): void {
  if (!current || step !== 'design') return;
  try {
    (preview ??= new Preview($<HTMLCanvasElement>('#three'))).show(current.holder, current.params);
  } catch {
    toast('The 3D preview needs WebGL. You can still download the files.');
  }
}
let queued = 0;
/** The newest rebuild, finished or not. */
let latest: Promise<void> = Promise.resolve();
function flushRebuild(): void {
  clearTimeout(queued);
  queued = 0;
  latest = rebuild();
}
function queueRebuild(): void {
  if (!queued) queued = window.setTimeout(flushRebuild, 30);
}
function changed(): void {
  remember(set);
  autosave();
  // Wait for a held arrow key to come to rest.
  clearTimeout(queued);
  queued = window.setTimeout(flushRebuild, 100);
}

// ---------- design form ----------
type NumKey = { [K in keyof Settings]-?: Settings[K] extends number ? K : never }[keyof Settings];
const setting = (label: string, key: NumKey, min: number, max: number, by: number, unit?: string) =>
  num(label, () => set[key], (v) => { set[key] = v; changed(); }, min, max, by, unit);
/** Changes that add or remove fields. */
const redo = () => { renderFields(); changed(); };

function renderFields(): void {
  rotation ??= autoRotation();
  const turnTo = (deg: number) => { rotation = normDeg(deg); band = null; preview?.reframe(); redo(); };
  const s = set.style, out = reachesOut(s), ring = s === 'loop' || s === 'sleeve';

  const cards = el('div', { className: 'cards' }, (Object.keys(STYLES) as Style[]).map((id) => {
    const b = button(STYLES[id].name, () => {
      if (set.style !== id) set.magnets = id === 'tray' ? 2 : 0;
      pickStyle = false;
      set.style = id;
      band = null; preview?.reframe(); redo();
    });
    b.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 32 32" aria-hidden="true">${STYLES[id].icon}</svg>`);
    b.classList.toggle('on', s === id);
    b.setAttribute('aria-pressed', String(s === id));
    return b;
  }));

  const size = (label: string, k: keyof Board, lo: number, hi: number) => num(label, () => set.custom[k], (v) => { set.custom = { ...set.custom, [k]: v }; changed(); }, lo, hi, 0.05);
  const id = set.boardId;

  redraw($('#fields'), [
    section('Holder', [cards, hint(STYLES[s].text)]),
    section('Tool', [
      ...(ring ? [choice('Cross-section', [['flat', 'Flat (pliers, wrenches)'], ['round', 'Round (screwdrivers)']], set.section, (v) => { set.section = v; preview?.reframe(); redo(); })] : []),
      ...(s === 'tray' ? [setting('Tray wall height', 'rim', 2, 60, 1)]
        : ring && set.section === 'round' ? [] : [setting('Tool thickness', 'toolThickness', 1, 120, 0.5), hint('Measure the thickest part that sits in the holder.')]),
      setting('Gap around the tool', 'clearance', 0.1, 5, 0.1),
      num('Angle', () => rotation ?? 0, (v) => { rotation = v; band = null; changed(); }, -180, 180, 0.5, '°'),
      el('div', { className: 'row' }, [
        button('Turn 90°', () => turnTo((rotation ?? 0) + 90)),
        button('Flip over', () => { mirror = !mirror; turnTo(-(rotation ?? 0)); }),
        button('Auto', () => turnTo(autoRotation())),
      ]),
    ]),
    section('Shape', [
      ...(s === 'hooks' ? [
        choice('Hooks go', [['outside', 'Either side of the handle'], ['guarded', 'Between the handles, with side guards'], ['inside', 'Between the handles only']], set.hookAt, (v) => { set.hookAt = v; band = null; redo(); }),
        ...(set.hookAt !== 'outside' ? [] : [choice('Rest', [['round', 'Rounded'], ['flat', 'Flat']], set.seat, (v) => { set.seat = v; changed(); }),
          tick('Level hooks (same height)', set.level, (v) => { set.level = v; changed(); })]),
        setting('Hook width', 'armWidth', 6, 60, 1), setting('Front lip', 'lipHeight', 2, 40, 1)] : []),
      ...(s === 'loop' ? [tick('Open at the front', set.slot, (v) => { set.slot = v; changed(); })] : []),
      ...(s === 'cradle' ? [setting('Lip overlap', 'lip', 1, 20, 0.5), setting('Drops in by (0 = from the top)', 'slide', 0, 200, 1)] : []),
      ...(out ? [] : [tick('Follow the tool’s shape', set.contour, (v) => { set.contour = v; changed(); }),
        num('Magnets', () => set.magnets, (v) => { set.magnets = Math.round(v); redo(); }, 0, 8, 1, ''),
        ...(set.magnets > 0 ? [setting('Magnet diameter', 'magnetDia', 2, 30, 0.5), setting('Magnet depth', 'magnetDepth', 0.5, 15, 0.1)] : [])]),
      setting('Wall', 'wall', 1.2, 15, 0.2),
      setting('Back plate', 'plate', set.mount === 'separate' ? 4 : 2, 20, 0.5),
      setting('Smooth outline', 'smooth', 0, 6, 0.2),
      button('Reset holder position', () => { band = null; changed(); }),
    ]),
    ...(out ? [section('Label and rack', [
      text('Raised label', set.text, 'e.g. HAMMER', 24, (v) => { set.text = v; redo(); }),
      num('Tools in a row', () => set.count, (v) => { set.count = Math.round(v); preview?.reframe(); redo(); }, 1, 10, 1, ''),
      setting('Spacing (0 = automatic)', 'spacing', 0, 300, 1),
    ], false, [set.text, set.count > 1 ? `${set.count} in a row` : ''].filter(Boolean).join(', '))] : []),
    section('Pegboard', [
      choice('Board', (Object.keys(BOARDS) as BoardId[]).map((k) => [k, BOARDS[k].name]), id, (v) => { set.boardId = v; redo(); }),
      ...(id === 'custom' ? [size('Hole spacing', 'pitch', 8, 100), size('Hole width', 'hole', 3, 20), size('Hole height', 'slot', 3, 40), size('Board thickness', 'thickness', 1, 25)]
        : [num('Board thickness', () => board().thickness, (v) => { set.thick = { ...set.thick, [id]: v }; changed(); }, 1, 25, 0.05)]),
      choice('Pegs', [['separate', 'Separate, press in (strongest)'], ['fused', 'Part of the holder'], ['flat', 'None, flat back']], set.mount,
        (v) => { set.mount = v; if (v === 'separate') set.plate = Math.max(4, set.plate); redo(); }),
      ...(set.mount !== 'flat' ? [setting('Peg every (0 = automatic)', 'pegEvery', 0, 20, 1, 'holes')] : []),
      ...(set.mount === 'separate' ? [setting('Peg fit gap', 'pegFit', 0, 0.6, 0.05), hint('Print the test piece first: a hook to try in your board, and three sockets to find the best fit gap.'),
        button('Download test piece', () => void saveTestPiece())] : []),
    ]),
    section('Printer', [setting('Bed width', 'bedX', 50, 1000, 10), setting('Bed depth', 'bedY', 50, 1000, 10), setting('Print height', 'bedZ', 50, 1000, 10)],
      false, sizes([set.bedX, set.bedY, set.bedZ])),
    section('File name', [text('Name', set.name, 'tool', 60, (v) => { set.name = v; autosave(); })], false, set.name),
  ]);
}

// ---------- files ----------
function download(data: BlobPart, name: string, type: string): void {
  const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
const fileName = () => (set.name.trim() || 'tool').replace(/[^\p{L}\p{N}_-]+/gu, '-');

async function saveModel(kind: '3mf' | 'stl'): Promise<void> {
  // Never export the model from before the last entry.
  if (queued) flushRebuild();
  await latest;
  if (!current) return;
  const { print, parts } = current.holder;
  if (kind === 'stl') download(toSTL(print), `${fileName()}-holder.stl`, 'model/stl');
  else download(await to3MF(parts, `${set.name || 'Tool'} holder`), `${fileName()}-holder.3mf`, 'model/3mf');
}
async function saveTestPiece(): Promise<void> {
  try {
    const { parts, gaps } = await engine.testPiece({ board: board(), plate: set.plate, pegFit: set.pegFit, upright: reachesOut(set.style) });
    download(toSTL(mergeMeshes(parts.map((p) => p.mesh))), 'peg-test.stl', 'model/stl');
    const per = PER[getUnit()];
    toast(`Sockets with one, two and three marks have a fit gap of ${gaps.map((g) => toShown(g, per)).join(', ')} ${getUnit()}. Enter the best one as Peg fit gap.`);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
}

interface Project {
  kind: 'pegboard-holder'; image: string; scale: [Pt, Pt] | null; len: string; unit: string; lenMm?: number;
  points: Pt[]; closed: boolean; rotation: number | null; mirror: boolean; band: Band | null; settings: Settings;
  /** No holder style was chosen for this outline yet. */
  pickStyle?: boolean;
}
const projectJson = (): string => JSON.stringify({
  kind: 'pegboard-holder', image: photoUrl, scale: editor.scaleLine, len: lenInput.value, unit: unitInput.value, lenMm,
  points: editor.points, closed: editor.closed, rotation, mirror, band, settings: set, pickStyle,
} satisfies Project);
async function openProject(json: string): Promise<void> {
  const p = JSON.parse(json) as Project;
  if (p.kind !== 'pegboard-holder' || !p.image.startsWith('data:image/')) throw new Error('Wrong file');
  const img = new Image();
  img.src = p.image;
  await img.decode();
  const c = el('canvas', { width: img.naturalWidth, height: img.naturalHeight });
  c.getContext('2d')!.drawImage(img, 0, 0);
  const point = (q: Pt): Pt => {
    const r: Pt = [Number(q[0]), Number(q[1])];
    if (!r.every(Number.isFinite)) throw new Error('Wrong file');
    return r;
  };
  const points = p.points.map(point), scale = p.scale && (p.scale.map(point) as [Pt, Pt]);
  set = upgrade(p.settings);
  usePhoto(c, set.name);
  pickStyle = p.pickStyle === true;
  photoUrl = p.image;
  editor.scaleLine = scale; editor.points = points; editor.closed = wasClosed = p.closed === true;
  showLength(p.lenMm ?? (Number(p.len) * Number(p.unit) || 0));
  rotation = Number.isFinite(p.rotation) ? p.rotation : null;
  mirror = p.mirror === true;
  band = p.band && Number.isFinite(p.band.bottom) && Number.isFinite(p.band.top) ? p.band : null;
  preview?.reframe();
  go(ready.design() ? 'design' : ready.trace() ? 'trace' : 'scale');
}

let saveTimer = 0;
function saveNow(): void {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (editor.image) void keep(projectJson());
}
/** Keeps the work in this browser, shortly after the last change. */
function autosave(): void {
  if (!editor.image) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 800);
}
async function offerResume(): Promise<void> {
  const json = await kept();
  if (!json || editor.image) return;
  let name = '';
  try { name = (JSON.parse(json) as Project).settings.name; } catch { return; }
  const b = $('#resume');
  b.textContent = name ? `Continue with “${name}”` : 'Continue where you left off';
  b.hidden = false;
  b.onclick = () => { openProject(json).catch(() => toast('The saved work could not be opened.')); };
}

// ---------- wiring ----------
const file = $<HTMLInputElement>('#file');
for (const id of ['#pick', '#open']) $(id).onclick = () => file.click();
file.onchange = () => { const f = file.files?.[0]; if (f) void loadFile(f); file.value = ''; };
$('#save').onclick = () => download(projectJson(), `${fileName()}-holder.json`, 'application/json');
$('#sample').onclick = () => {
  usePhoto(samplePhoto(), 'hammer');
  editor.scaleLine = SAMPLE_RULER.map((p): Pt => [...p]) as [Pt, Pt];
  showLength(150);
  refresh();
  editor.draw();
  toast('In your own photo you would drag this line along the ruler. Here it is already in place.');
};
document.addEventListener('dragover', (e) => { e.preventDefault(); $('#drop').classList.add('over'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#drop').classList.remove('over'); });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  $('#drop').classList.remove('over');
  const f = e.dataTransfer?.files[0];
  if (f) void loadFile(f);
});
document.addEventListener('paste', (e) => { const f = e.clipboardData?.files[0]; if (f) void loadFile(f); });
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) saveNow(); });

all('[data-go]').forEach((b) => { b.onclick = () => go(b.dataset.go as Step); });
all('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode as Mode); });
all('[data-scale]').forEach((b) => { b.onclick = () => setScaleBy(b.dataset.scale as 'scale' | 'corners'); });
all('[data-zoom]').forEach((b) => { b.onclick = () => editor.zoom(Number(b.dataset.zoom)); });
all('[data-view]').forEach((b) => {
  b.onclick = () => {
    if (preview) preview.view = b.dataset.view as 'wall' | 'bed';
    all('[data-view]').forEach((o) => o.classList.toggle('on', o === b));
    $('#ghost').hidden = b.dataset.view === 'bed';
    showPreview();
  };
});
$('#ghost').onclick = () => {
  if (!preview) return;
  preview.showTool = !preview.showTool;
  $('#ghost').textContent = preview.showTool ? 'Hide tool' : 'Show tool';
  showPreview();
};
$('#fit').onclick = () => editor.fit();
const rescaled = () => { band = null; refresh(); editor.draw(); };
// The list beside the length says what the typed number means, so it does not convert that number.
const typed = () => { lenMm = Math.max(0, parseLength(lenInput.value) * Number(unitInput.value)) || 0; rescaled(); };
lenInput.addEventListener('input', typed);
lenInput.addEventListener('change', () => { if (lenMm > 0) { showLength(lenMm, Number(unitInput.value)); refresh(); editor.draw(); } });
unitInput.addEventListener('input', () => { useUnit(unitInput.value === '25.4' ? 'in' : 'mm'); typed(); if (!lenInput.value) showLength(0, Number(unitInput.value)); });
realInput.addEventListener('change', useRealLength);
all('[data-unit]').forEach((b) => {
  b.onclick = () => {
    useUnit(b.dataset.unit as Unit);
    showLength(lenMm);
    refresh();
    editor.draw();
    if (step === 'design') { renderFields(); flushRebuild(); }
  };
});
$('#redoLine').onclick = () => { editor.scaleLine = null; rescaled(); };
$('#straighten').onclick = straightenPhoto;
$('#unstraighten').onclick = unstraighten;
$('#redoCorners').onclick = () => { editor.corners = []; refresh(); editor.draw(); };
const KNOWN: [string, number][] = [['Bank card, long side', 85.6], ['US quarter', 24.26], ['US dollar bill', 156], ['Letter paper, long side', 279.4], ['A4 paper, long side', 297]];
$('#known').append(...KNOWN.map(([n, mm]) => button(n, () => { showLength(mm); rescaled(); })));
for (const id of ['#sens', '#shadow']) $(id).addEventListener('change', runLasso);
$('#brush').addEventListener('input', () => { editor.brush = Number($<HTMLInputElement>('#brush').value); });
$('#undo').onclick = () => editor.undo();
$('#redo').onclick = () => editor.redo();
$('#delPt').onclick = () => editor.removeSelected();
$('#clear').onclick = () => { traceId++; lastLasso = null; editor.clear(); setMode('lasso'); };
$('#save3mf').onclick = () => void saveModel('3mf');
$('#stl').onclick = () => void saveModel('stl');
const hold = (e: KeyboardEvent, on: boolean) => {
  if (e.key !== ' ' || $('#photo').hidden || (e.target as Element).closest('input,select,button')) return;
  e.preventDefault();
  editor.panning = on;
};
document.addEventListener('keydown', (e) => hold(e, true));
document.addEventListener('keyup', (e) => { if (e.key === ' ') editor.panning = false; });
document.addEventListener('keydown', (e) => {
  if (step !== 'trace' || (e.target as Element).closest('input,select')) return;
  const key = e.key.toLowerCase(), cmd = e.ctrlKey || e.metaKey;
  if (e.key === 'Enter' && editor.mode === 'draw') { e.preventDefault(); editor.finish(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); editor.removeSelected(); }
  else if (cmd && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); editor.redo(); }
  else if (cmd && key === 'z') { e.preventDefault(); editor.undo(); }
});

editor.onLasso = (path) => { lastLasso = path; runLasso(); };
editor.onBrush = runBrush;
let wasClosed = false;
editor.onChange = () => {
  if (editor.closed && !wasClosed && editor.mode === 'draw') {
    rotation = null; pickStyle = true;
    queueMicrotask(() => setMode('edit'));
  }
  wasClosed = editor.closed;
  band = null; // the outline or the scale changed
  refresh();
};
editor.onSelect = refresh;
wall.onBand = (which, y) => {
  if (!band) return;
  if (set.style === 'hooks') band.bottom = y;
  else if (set.style === 'sleeve') band.top = Math.max(y, current ? bounds(current.tool).y0 + 30 : y);
  else if (which === 'top') band.top = Math.max(y, band.bottom + 8);
  else band.bottom = Math.min(y, band.top - 8);
  const l = lines();
  wall.setBand(l.bottom, l.top);
  autosave();
  queueRebuild();
};

let savedUnit: string | null = null;
try { savedUnit = localStorage.getItem('holder-unit'); } catch { /* private mode */ }
useUnit(savedUnit === 'in' ? 'in' : 'mm');
showLength(0);
go('photo');
void offerResume();
