/** Turns text into outlines by drawing it large and tracing the result, so no font file is needed. */
import { signedArea, simplifyRing, type Pt } from './geometry';
import { isoLoops } from './trace';

let last: { text: string; rings: Pt[][] | null } = { text: '', rings: null };

export function textOutline(raw: string): Pt[][] | null {
  const text = raw.trim().toUpperCase();
  if (text === last.text) return last.rings;
  last = { text, rings: null };
  if (!text) return null;
  const size = 90, pad = 12, font = `700 ${size}px "Arial Rounded MT Bold", Arial, Helvetica, sans-serif`;
  const c = document.createElement('canvas');
  let g = c.getContext('2d')!;
  g.font = font;
  g.letterSpacing = '5px'; // thin gaps between letters would close up in print
  c.width = Math.ceil(g.measureText(text).width) + 2 * pad;
  c.height = Math.ceil(size * 1.4) + 2 * pad;
  g = c.getContext('2d', { willReadFrequently: true })!;
  g.font = font;
  g.letterSpacing = '5px';
  g.textBaseline = 'middle';
  g.fillText(text, pad, c.height / 2);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const f = Float32Array.from({ length: c.width * c.height }, (_, i) => d[i * 4 + 3]! / 255);
  const rings = isoLoops(f, c.width, c.height).map((r) => simplifyRing(r, 0.5)).filter((r) => r.length > 2)
    .map((r) => r.map(([x, y]): Pt => [x / size, -y / size]));
  if (!rings.length) return null;
  // Outlines must run counter-clockwise; the largest ring is always an outline.
  const big = rings.reduce((a, r) => (Math.abs(signedArea(r)) > Math.abs(signedArea(a)) ? r : a));
  last.rings = signedArea(big) < 0 ? rings.map((r) => r.reverse()) : rings;
  return last.rings;
}
