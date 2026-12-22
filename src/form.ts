/** Building blocks for the design form. */
import { clamp } from './geometry';
import { getUnit, parseLength, PER, shownStep, toShown } from './units';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, kids: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
/** Lets the focus return to the same control after the form is drawn again. */
const keyed = <T extends HTMLElement>(e: T, key: string): T => { e.dataset.k = key; return e; };
export function redraw(host: HTMLElement, kids: HTMLElement[]): void {
  const key = host.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.k : undefined;
  host.replaceChildren(...kids);
  if (key !== undefined) [...host.querySelectorAll<HTMLElement>('[data-k]')].find((e) => e.dataset.k === key)?.focus({ preventScroll: true });
}

const openState = new Map<string, boolean>();
/** A part of the form that folds away; `note` says what is inside while it is closed. */
export function section(title: string, kids: HTMLElement[], open = true, note = ''): HTMLElement {
  const d = el('details', { open: openState.get(title) ?? open }, [keyed(el('summary', {}, [title, el('small', { textContent: note })]), title), ...kids]);
  d.addEventListener('toggle', () => openState.set(title, d.open));
  return d;
}

/** A number box. Without a unit of its own it is a length: shown in the chosen unit, stored in millimeters. */
export function num(label: string, get: () => number, put: (v: number) => void, min: number, max: number, by: number, unit?: string): HTMLElement {
  const per = unit === undefined ? PER[getUnit()] : 1, stepBy = unit === undefined ? shownStep(by) : by;
  const shown = () => String(toShown(get(), per));
  // Spinner arrows count from the minimum, so that has to be a multiple of the step.
  const low = per === 1 ? min : Number((Math.ceil(min / per / stepBy - 1e-9) * stepBy).toFixed(3));
  // Number boxes refuse "5 7/8", so inches use a text box with its own arrow keys.
  const asText = per !== 1;
  const i = keyed(el('input', { className: 'n', type: asText ? 'text' : 'number', autocomplete: 'off', min: String(low), max: String(per === 1 ? max : toShown(max)), step: String(stepBy), value: shown() }), label);
  const read = () => (asText ? parseLength(i.value) : i.valueAsNumber) * per;
  if (asText) i.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const v = read();
    i.value = String(toShown(clamp((Number.isFinite(v) ? v : get()) + (e.key === 'ArrowUp' ? 1 : -1) * stepBy * per, min, max), per));
    i.dispatchEvent(new Event('change'));
  });
  // Only a finished entry (Enter, Tab, clicking away or the arrows) rebuilds the model.
  i.addEventListener('change', () => {
    const v = read();
    if (Number.isFinite(v)) put(clamp(v, min, max));
    i.value = shown();
  });
  return el('label', { className: 'f' }, [el('span', { textContent: label }), i, el('span', { textContent: unit ?? getUnit() })]);
}
export function choice<T extends string>(label: string, opts: [T, string][], value: T, put: (v: T) => void): HTMLElement {
  const s = keyed(el('select', {}, opts.map(([v, textContent]) => el('option', { value: v, textContent }))), label);
  s.value = value;
  s.addEventListener('change', () => put(s.value as T));
  return el('label', { className: 'f w' }, [el('span', { textContent: label }), s]);
}
export function tick(label: string, checked: boolean, put: (v: boolean) => void): HTMLElement {
  const i = keyed(el('input', { type: 'checkbox', checked }), label);
  i.onchange = () => put(i.checked);
  return el('label', { className: 'f c' }, [el('span', { textContent: label }), i]);
}
export function text(label: string, value: string, placeholder: string, maxLength: number, put: (v: string) => void): HTMLElement {
  const i = keyed(el('input', { type: 'text', value, placeholder, maxLength }), label);
  i.onchange = () => put(i.value);
  return el('label', { className: 'f w' }, [el('span', { textContent: label }), i]);
}
export const button = (textContent: string, onclick: () => void) => keyed(el('button', { type: 'button', textContent, onclick }), textContent);
export const hint = (textContent: string) => el('p', { className: 'small', textContent });
