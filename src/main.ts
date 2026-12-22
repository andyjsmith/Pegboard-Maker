import './style.css';
import Module, { type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { Editor, type Mode } from './editor';
import { apply, bounds, clamp, findCrotch, dist, hangRotation, normDeg, photoToWall, selfIntersects, smoothRing, suggestBand, suggestGrab, type Pt } from './geometry';
import { bandLimits, buildHolder, DEFAULTS, reachesOut, type Holder, type Params, type Style } from './holder';
import { textOutline } from './label';
import { BOARDS, type Board, type BoardId } from './pegs';
import { Preview } from './preview';
import { samplePhoto } from './sample';
import { toSTL } from './stl';
import { autoTrace } from './trace';
import { getUnit, parseLength, PER, setUnit, shownStep, sizes, toShown, type Unit } from './units';
import { WallView } from './wall';

type Step = 'photo' | 'scale' | 'trace' | 'design';
type Settings = Omit<typeof DEFAULTS, 'label'> & { text: string; boardId: BoardId; custom: Board; thick: Partial<Record<BoardId, number>>; smooth: number; name: string };
type Band = { bottom: number; top: number };

const $ = <T extends Element = HTMLElement>(q: string): T => {
  const e = document.querySelector<T>(q);
  if (!e) throw new Error(`Missing ${q}`);
  return e;
};
const all = <T extends HTMLElement = HTMLElement>(q: string): T[] => [...document.querySelectorAll<T>(q)];
const lenInput = $<HTMLInputElement>('#len'), unitInput = $<HTMLSelectElement>('#unit');

// ---------- state ----------
const STYLES: [Style, string, string][] = [
  ['hooks', 'Hooks', 'Two arms either side of the handle, or one up between the handles of pliers.'],
  ['loop', 'Loop or cup', 'A collar shaped to the tool. Drag it below the tip to close it into a cup.'],
  ['sleeve', 'Grip and cup', 'A cup under the tip and a grip higher up. For pencils, pens and other straight tools.'],
  ['cradle', 'Shaped cradle', 'Follows the outline flat against the board.'],
  ['tray', 'Open tray', 'Follows the whole outline. Magnets hold the tool in.'],
];
const { label: _none, ...BASE } = DEFAULTS;
const FRESH: Settings = { ...BASE, text: '', boardId: 'us14', custom: { ...BOARDS.custom.board }, thick: {}, smooth: 0.6, name: '' };
/** Settings from an earlier version or a file, brought up to date. */
function upgrade(s: Partial<Settings>): Settings {
  const n = { ...FRESH, ...s };
  if (!STYLES.some(([id]) => id === n.style)) n.style = 'loop'; // the old closed pocket
  if (reachesOut(n.style)) n.magnets = 0;
  if (typeof n.thick !== 'object' || n.thick === null) n.thick = {};
  return n;
}
function stored(): Settings {
  try {
    return { ...upgrade(JSON.parse(localStorage.getItem('holder-settings') ?? '{}') as Partial<Settings>), name: '', text: '', count: 1, spacing: 0 };
  } catch {
    return { ...FRESH };
  }
}
let set: Settings = stored();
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
let lastBox: [Pt, Pt] | null = null;
let wasm: ManifoldToplevel | null = null;
let current: { holder: Holder; tool: Pt[]; params: Params } | null = null;

const editor = new Editor($<HTMLCanvasElement>('#photo'));
const wall = new WallView($<SVGSVGElement>('#wall'));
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
  try { localStorage.setItem('holder-unit', u); } catch { /* private mode */ }
}

let toastTimer = 0;
function toast(msg: string): void {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 4500);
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
  if (s === 'scale') editor.setMode('scale');
  if (s === 'trace') setMode(editor.closed ? 'edit' : 'box');
  if (s === 'design') { renderFields(); rebuild(); }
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
  $<HTMLButtonElement>('#save').disabled = !editor.image;
  $<HTMLButtonElement>('#redoLine').disabled = !editor.scaleLine;
  $<HTMLButtonElement>('#undo').disabled = !editor.canUndo;
  $<HTMLButtonElement>('#delPt').disabled = editor.selected < 0;
  $<HTMLButtonElement>('#clear').disabled = !editor.points.length;
  const k = mmPerPx();
  editor.scaleLabel = k ? `${lenInput.value} ${unitInput.selectedOptions[0]!.text}` : '';
  $('#scaleInfo').textContent = !editor.scaleLine ? 'No line yet. Drag one on the photo.'
    : k ? `The photo shows about ${sizes([editor.image!.width * k, editor.image!.height * k])}.`
    : lenInput.value.trim() ? 'That length is not clear yet. Use a number like 5.875 or 5 7/8.' : 'Now enter the length.';
  const info = $('#traceInfo');
  if (editor.closed && k) {
    const b = bounds(editor.points);
    info.textContent = selfIntersects(editor.points) ? 'The outline crosses itself. Untangle it before you continue.'
      : `Outline: ${sizes([(b.x1 - b.x0) * k, (b.y1 - b.y0) * k])} as photographed. Check this against the real tool.`;
  } else {
    info.textContent = editor.points.length ? `${editor.points.length} points so far.` : '';
  }
}

const HELP: Record<Mode, string> = {
  scale: '',
  box: 'Drag a box around the tool. Leave some background on every side and keep other objects out.',
  draw: 'Click around the edge of the tool. Click the first point, or press Enter, to close the outline.',
  edit: 'Drag points to move them. Click on the line to add one. Right-click or press Delete to remove one.',
};
function setMode(m: Mode): void {
  if (m === 'draw' && editor.closed) editor.clear();
  editor.setMode(m);
  all('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  $('#modeHelp').textContent = HELP[m];
  $('#autoOpts').hidden = m === 'draw' || (m === 'edit' && !lastBox);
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
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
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
  editor.load(c);
  photoUrl = c.toDataURL('image/jpeg', 0.88);
  rotation = null; mirror = false; band = null; lastBox = null;
  set.name = name;
  pickStyle = true;
  showLength(0);
  go('scale');
}

// ---------- tracing ----------
function runAuto(): void {
  const img = editor.image;
  if (!img || !lastBox) return;
  const [a, b] = lastBox;
  const x = Math.floor(Math.min(a[0], b[0])), y = Math.floor(Math.min(a[1], b[1]));
  const w = Math.ceil(Math.abs(a[0] - b[0])), h = Math.ceil(Math.abs(a[1] - b[1]));
  const s = Math.min(1, 900 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  const o = autoTrace(g.getImageData(0, 0, c.width, c.height), {
    sensitivity: Number($<HTMLInputElement>('#sens').value),
    shadow: Number($<HTMLInputElement>('#shadow').value),
  });
  if (!o) { toast('No tool found there. Raise the sensitivity, or draw the outline by hand.'); return; }
  const sx = w / c.width, sy = h / c.height;
  rotation = null; band = null; pickStyle = true;
  editor.setOutline(o.map(([u, v]): Pt => [clamp(u * sx + x, 0, img.width), clamp(v * sy + y, 0, img.height)]));
  setMode('edit');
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

function rebuild(): void {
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
  const params: Params = { ...set, label: reachesOut(set.style) ? textOutline(set.text) : null, board: board(), bandBottom: band.bottom, bandTop: band.top };
  let holder: Holder | null = null;
  const msgs: string[] = [];
  if (!wasm) {
    msgs.push('Starting the 3D engine…');
  } else {
    try {
      holder = buildHolder(wasm, tool, params);
      msgs.push(...holder.warnings);
    } catch (e) {
      msgs.push(e instanceof Error ? e.message : String(e));
    }
  }
  current = holder ? { holder, tool, params } : null;
  $('#warn').replaceChildren(...msgs.map((textContent) => el('li', { textContent })));
  $<HTMLButtonElement>('#stl').disabled = !holder;
  $('#stats').textContent = holder
    ? `Needs ${sizes(holder.printSize.map((v) => Math.ceil(v)))}, at most ${Math.round(holder.volumeCm3 * 1.24)} g of PLA. ${printAdvice(holder, params)}${stepNote(holder)}`
    : '';
  wall.render({
    tool, holder, board: params.board, bottom: set.style === 'sleeve' ? band.top : band.bottom, top: set.style === 'hooks' || set.style === 'sleeve' ? null : band.top, magnetR: set.magnetDia / 2,
    photo: { url: photoUrl, w: editor.image!.width, h: editor.image!.height, m },
  });
  showPreview();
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
  if (!current) return;
  try {
    (preview ??= new Preview($<HTMLCanvasElement>('#three'))).show(current.holder, current.params);
  } catch {
    toast('The 3D preview needs WebGL. You can still download the STL.');
  }
}
let queued = 0;
function flushRebuild(): void {
  clearTimeout(queued);
  queued = 0;
  rebuild();
}
function queueRebuild(): void {
  if (!queued) queued = window.setTimeout(flushRebuild, 30);
}
function changed(): void {
  try { localStorage.setItem('holder-settings', JSON.stringify(set)); } catch { /* private mode */ }
  // Wait for a held arrow key to come to rest.
  clearTimeout(queued);
  queued = window.setTimeout(flushRebuild, 100);
}

// ---------- design form ----------
type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, kids: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const group = (title: string, ...kids: HTMLElement[]) => el('fieldset', {}, [el('legend', { textContent: title }), ...kids]);
function num(label: string, get: () => number, put: (v: number) => void, min: number, max: number, by: number, unit?: string): HTMLElement {
  // Without a unit of its own the field is a length: shown in the chosen unit, stored in millimeters.
  const per = unit === undefined ? PER[getUnit()] : 1, stepBy = unit === undefined ? shownStep(by) : by;
  const shown = () => String(toShown(get(), per));
  // Spinner arrows count from the minimum, so that has to be a multiple of the step.
  const low = per === 1 ? min : Number((Math.ceil(min / per / stepBy - 1e-9) * stepBy).toFixed(3));
  // Number boxes refuse "5 7/8", so inches use a text box with its own arrow keys.
  const asText = per !== 1;
  const i = el('input', { className: 'n', type: asText ? 'text' : 'number', autocomplete: 'off', min: String(low), max: String(per === 1 ? max : toShown(max)), step: String(stepBy), value: shown() });
  const read = () => (asText ? parseLength(i.value) : i.valueAsNumber) * per;
  if (asText) i.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const v = read();
    put(clamp((Number.isFinite(v) ? v : get()) + (e.key === 'ArrowUp' ? 1 : -1) * stepBy * per, min, max));
    i.value = shown();
    changed();
  });
  // Only a finished entry (Enter, Tab, clicking away or the arrows) rebuilds the model.
  i.addEventListener('change', () => {
    const v = read();
    put(Number.isFinite(v) ? clamp(v, min, max) : get());
    i.value = shown();
    changed();
  });
  return el('label', { className: 'f' }, [el('span', { textContent: label }), i, el('span', { textContent: unit ?? getUnit() })]);
}
const setting = (label: string, key: NumKey, min: number, max: number, by: number, unit?: string) =>
  num(label, () => set[key], (v) => { set[key] = v; }, min, max, by, unit);
function choice<T extends string>(label: string, opts: [T, string][], get: () => T, put: (v: T) => void): HTMLElement {
  const s = el('select', {}, opts.map(([value, textContent]) => el('option', { value, textContent })));
  s.value = get();
  s.addEventListener('change', () => { put(s.value as T); renderFields(); changed(); });
  return el('label', { className: 'f w' }, [el('span', { textContent: label }), s]);
}
function tick(label: string, key: 'contour' | 'slot' | 'level'): HTMLElement {
  const i = el('input', { type: 'checkbox', checked: set[key] });
  i.onchange = () => { set[key] = i.checked; changed(); };
  return el('label', { className: 'f c' }, [el('span', { textContent: label }), i]);
}
const button = (textContent: string, onclick: () => void) => el('button', { type: 'button', textContent, onclick });


function renderFields(): void {
  rotation ??= autoRotation();
  const turnTo = (deg: number) => { rotation = normDeg(deg); band = null; preview?.reframe(); renderFields(); changed(); };

  const cards = el('div', { className: 'cards' }, STYLES.map(([id, name, text]) => {
    const b = el('button', { type: 'button', className: set.style === id ? 'on' : '' }, [el('b', { textContent: name }), el('small', { textContent: text })]);
    b.setAttribute('aria-pressed', String(set.style === id));
    b.onclick = () => {
      if (set.style !== id) set.magnets = id === 'tray' ? 2 : 0;
      pickStyle = false;
      set.style = id;
      band = null; preview?.reframe(); renderFields(); changed();
    };
    return b;
  }));
  const name = el('input', { type: 'text', value: set.name, placeholder: 'tool' });
  name.oninput = () => { set.name = name.value; };

  const text = el('input', { type: 'text', value: set.text, placeholder: 'e.g. HAMMER', maxLength: 24 });
  text.onchange = () => { set.text = text.value; changed(); };

  const peg = group('Pegboard',
    choice('Board', (Object.keys(BOARDS) as BoardId[]).map((k) => [k, BOARDS[k].name]), () => set.boardId, (v) => { set.boardId = v; }));
  if (set.boardId === 'custom') {
    const c = (label: string, k: keyof Board, lo: number, hi: number) => num(label, () => set.custom[k], (v) => { set.custom = { ...set.custom, [k]: v }; }, lo, hi, 0.05);
    peg.append(c('Hole spacing', 'pitch', 8, 100), c('Hole width', 'hole', 3, 20), c('Hole height', 'slot', 3, 40), c('Board thickness', 'thickness', 1, 25));
  } else {
    const id = set.boardId;
    peg.append(num('Board thickness', () => board().thickness, (v) => { set.thick = { ...set.thick, [id]: v }; }, 1, 25, 0.05));
  }
  peg.append(choice('Pegs', [['separate', 'Separate, press in (strongest)'], ['fused', 'Part of the holder'], ['flat', 'None, flat back']],
    () => set.mount, (v) => { set.mount = v; if (v === 'separate') set.plate = Math.max(4, set.plate); }));
  if (set.mount !== 'flat') peg.append(setting('Peg every (0 = automatic)', 'pegEvery', 0, 20, 1, 'holes'));
  if (set.mount === 'separate') peg.append(setting('Peg fit gap', 'pegFit', 0, 0.6, 0.05));

  const count = setting('Number', 'magnets', 0, 8, 1, '');
  count.querySelector('input')!.addEventListener('change', renderFields);

  const aside = $('aside'), y = aside.scrollTop;
  $('#fields').replaceChildren(
    group('Holder', cards),
    group('Tool',
      ...(set.style === 'loop' || set.style === 'sleeve' ? [choice('Cross-section', [['flat', 'Flat (pliers, wrenches)'], ['round', 'Round (screwdrivers)']], () => set.section, (v) => { set.section = v; preview?.reframe(); })] : []),
      ...(set.style === 'tray' ? [setting('Tray wall height', 'rim', 2, 60, 1)]
        : (set.style === 'loop' || set.style === 'sleeve') && set.section === 'round' ? [] : [setting('Tool thickness', 'toolThickness', 1, 120, 0.5)]),
      setting('Gap around the tool', 'clearance', 0.1, 5, 0.1),
      num('Angle', () => rotation ?? 0, (v) => { rotation = v; band = null; }, -180, 180, 0.5, '°'),
      el('div', { className: 'row' }, [
        button('Turn 90°', () => turnTo((rotation ?? 0) + 90)),
        button('Flip over', () => { mirror = !mirror; turnTo(-(rotation ?? 0)); }),
        button('Auto', () => { turnTo(autoRotation()); }),
      ]),
      button('Reset holder position', () => { band = null; changed(); })),
    ...(reachesOut(set.style) ? [group('Label and rack',
      el('label', { className: 'f w' }, [el('span', { textContent: 'Raised label' }), text]),
      num('Tools in a row', () => set.count, (v) => { set.count = Math.round(v); preview?.reframe(); }, 1, 10, 1, ''),
      setting('Spacing (0 = automatic)', 'spacing', 0, 300, 1))] : []),
    peg,
    group('Body',
      setting('Wall', 'wall', 1.2, 15, 0.2),
      setting('Back plate', 'plate', set.mount === 'separate' ? 4 : 2, 20, 0.5),
      ...(set.style === 'hooks' ? [
        choice('Hooks go', [['outside', 'Either side of the handle'], ['guarded', 'Between the handles, with side guards'], ['inside', 'Between the handles only']], () => set.hookAt, (v) => { set.hookAt = v; band = null; }),
        ...(set.hookAt !== 'outside' ? [] : [choice('Rest', [['round', 'Rounded'], ['flat', 'Flat']], () => set.seat, (v) => { set.seat = v; }),
          tick('Level hooks (same height)', 'level')]),
        setting('Hook width', 'armWidth', 6, 60, 1), setting('Front lip', 'lipHeight', 2, 40, 1)] : []),
      ...(set.style === 'loop' ? [tick('Open at the front', 'slot')] : []),
      ...(set.style === 'cradle' ? [setting('Lip overlap', 'lip', 1, 20, 0.5), setting('Drops in by (0 = from the top)', 'slide', 0, 200, 1)] : []),
      setting('Smooth outline', 'smooth', 0, 6, 0.2),
      ...(reachesOut(set.style) ? [] : [tick('Follow the tool’s shape', 'contour')])),
    ...(reachesOut(set.style) ? [] : [group('Magnets', count,
      ...(set.magnets > 0 ? [setting('Diameter', 'magnetDia', 2, 30, 0.5), setting('Depth', 'magnetDepth', 0.5, 15, 0.1)] : []))]),
    group('File', el('label', { className: 'f w' }, [el('span', { textContent: 'Name' }), name])),
  );
  aside.scrollTop = y;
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

interface Project {
  kind: 'pegboard-holder'; image: string; scale: [Pt, Pt] | null; len: string; unit: string; lenMm?: number;
  points: Pt[]; closed: boolean; rotation: number | null; mirror: boolean; band: Band | null; settings: Settings;
}
function saveProject(): void {
  const p: Project = {
    kind: 'pegboard-holder', image: photoUrl, scale: editor.scaleLine, len: lenInput.value, unit: unitInput.value, lenMm,
    points: editor.points, closed: editor.closed, rotation, mirror, band, settings: set,
  };
  download(JSON.stringify(p), `${fileName()}-holder.json`, 'application/json');
}
async function openProject(text: string): Promise<void> {
  const p = JSON.parse(text) as Project;
  if (p.kind !== 'pegboard-holder' || !p.image.startsWith('data:image/')) throw new Error('Wrong file');
  const img = new Image();
  img.src = p.image;
  await img.decode();
  const c = el('canvas', { width: img.naturalWidth, height: img.naturalHeight });
  c.getContext('2d')!.drawImage(img, 0, 0);
  set = upgrade(p.settings);
  usePhoto(c, set.name);
  pickStyle = false;
  photoUrl = p.image;
  editor.scaleLine = p.scale; editor.points = p.points; editor.closed = p.closed;
  wasClosed = p.closed;
  showLength(p.lenMm ?? (Number(p.len) * Number(p.unit) || 0));
  rotation = p.rotation; mirror = p.mirror; band = p.band;
  preview?.reframe();
  go(ready.design() ? 'design' : ready.trace() ? 'trace' : 'scale');
}

// ---------- wiring ----------
const file = $<HTMLInputElement>('#file');
for (const id of ['#pick', '#open']) $(id).onclick = () => file.click();
file.onchange = () => { const f = file.files?.[0]; if (f) void loadFile(f); file.value = ''; };
$('#save').onclick = saveProject;
$('#sample').onclick = () => {
  usePhoto(samplePhoto(), 'hammer');
  showLength(150);
  refresh();
  toast('The ruler in this picture is 150 mm long, and that length is filled in. Drag a line from 0 to 150.');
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

all('[data-go]').forEach((b) => { b.onclick = () => go(b.dataset.go as Step); });
all('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode as Mode); });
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
  $('#ghost').setAttribute('aria-pressed', String(preview.showTool));
  showPreview();
};
$('#fit').onclick = () => editor.fit();
const rescaled = () => { band = null; refresh(); editor.draw(); };
// The list beside the length says what the typed number means, so it does not convert that number.
const typed = () => { lenMm = Math.max(0, parseLength(lenInput.value) * Number(unitInput.value)) || 0; rescaled(); };
lenInput.addEventListener('input', typed);
lenInput.addEventListener('change', () => { if (lenMm > 0) { showLength(lenMm, Number(unitInput.value)); refresh(); editor.draw(); } });
unitInput.addEventListener('input', () => { useUnit(unitInput.value === '25.4' ? 'in' : 'mm'); typed(); if (!lenInput.value) showLength(0, Number(unitInput.value)); });
all('[data-unit]').forEach((b) => {
  b.onclick = () => {
    useUnit(b.dataset.unit as Unit);
    showLength(lenMm);
    refresh();
    editor.draw();
    if (step === 'design') { renderFields(); rebuild(); }
  };
});
$('#redoLine').onclick = () => { editor.scaleLine = null; rescaled(); };
const KNOWN: [string, number][] = [['Bank card, long side', 85.6], ['US quarter', 24.26], ['US dollar bill', 156], ['Letter paper, long side', 279.4], ['A4 paper, long side', 297]];
$('#known').append(...KNOWN.map(([n, mm]) => button(n, () => { showLength(mm); rescaled(); })));
$('#auto').onclick = () => { const i = editor.image; if (i) { lastBox = [[0, 0], [i.width, i.height]]; runAuto(); } };
for (const id of ['#sens', '#shadow']) $(id).addEventListener('change', runAuto);
$('#undo').onclick = () => editor.undo();
$('#delPt').onclick = () => editor.removeSelected();
$('#clear').onclick = () => { editor.clear(); setMode('box'); };
$('#stl').onclick = () => {
  if (queued) flushRebuild(); // never export the model from before the last entry
  if (current) download(toSTL(current.holder.print), `${fileName()}-holder.stl`, 'model/stl');
};
document.addEventListener('keydown', (e) => {
  if (step !== 'trace' || (e.target as Element).closest('input,select')) return;
  if (e.key === 'Enter' && editor.mode === 'draw') { e.preventDefault(); editor.finish(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); editor.removeSelected(); }
  else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); editor.undo(); }
});

editor.onBox = (a, b) => { lastBox = [a, b]; runAuto(); };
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
wall.onBand = (which, y) => {
  if (!band) return;
  if (set.style === 'hooks') band.bottom = y;
  else if (set.style === 'sleeve') band.top = Math.max(y, bounds(current?.tool ?? []).y0 + 30);
  else if (which === 'top') band.top = Math.max(y, band.bottom + 8);
  else band.bottom = Math.min(y, band.top - 8);
  queueRebuild();
};

let savedUnit: string | null = null;
try { savedUnit = localStorage.getItem('holder-unit'); } catch { /* private mode */ }
useUnit(savedUnit === 'in' ? 'in' : 'mm');
showLength(0);
go('photo');
Module({ locateFile: () => wasmUrl })
  .then((m) => { m.setup(); wasm = m; rebuild(); })
  .catch(() => toast('The 3D engine could not start. Try a current version of Chrome, Edge, Firefox or Safari.'));
