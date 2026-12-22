/**
 * Display units. Every size in the app is stored in millimeters; these helpers only change how it is
 * shown and typed, so switching back and forth never alters the design.
 */
export type Unit = 'mm' | 'in';
export const PER: Record<Unit, number> = { mm: 1, in: 25.4 };

let unit: Unit = 'mm';
export const getUnit = (): Unit => unit;
export function setUnit(u: Unit): void { unit = u; }

/** The number to show in an input, without trailing zeros. Four places in inches, so 1/16 shows as 0.0625. */
export const toShown = (mm: number, per = PER[unit]): number => Number((mm / per).toFixed(per === PER.in ? 4 : 3));

/** Reads what people write off a tape measure: 5.875, 7/8, 5 7/8, 5-7/8, 5⅞, 5 7/8". NaN if unclear. */
export function parseLength(raw: string): number {
  const s = raw.replace(/[¼-¾⅐-⅞]/g, (c) => ` ${c.normalize('NFKD')}`).replace(/\u2044/g, '/').replace(/\s*(?:["″”]|in)\s*$/i, '').trim();
  if (/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(s)) return Number(s.replace(',', '.'));
  const m = /^(?:(\d+)(?:\s+|\s*-\s*))?(\d+)\s*\/\s*(\d+)$/.exec(s);
  return m && Number(m[3]) > 0 ? Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]) : NaN;
}

/** A tidy spinner step close to the given one. */
export function shownStep(mm: number): number {
  if (unit === 'mm') return mm;
  const raw = mm / 25.4, mag = 10 ** Math.floor(Math.log10(raw));
  return Number(([1, 2, 5, 10].find((n) => n * mag >= raw)! * mag).toPrecision(1));
}

/** Sizes for a sentence, e.g. "56 × 74 mm" or "2.2 × 2.91 in". */
export function sizes(mm: number[], digits = 0): string {
  return `${mm.map((v) => (unit === 'mm' ? v.toFixed(digits) : (v / 25.4).toFixed(2))).join(' × ')} ${unit}`;
}
