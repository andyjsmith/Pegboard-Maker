import { describe, expect, it } from 'vitest';
import { type Pt } from '../src/geometry';
import { buildHolder, type Holder, type Params } from '../src/holder';
import { BOARDS } from '../src/pegs';
import { wasm, hammer, driver, params, closed, solid, sound } from './helpers';

describe('pegs, racks and labels', () => {
  it('makes the pegs shorter for a thinner board', () => {
    // Fused hooks reach behind the board, so the holder's deepest point follows the thickness.
    const deep = (thickness: number) => {
      const h = buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', mount: 'fused', board: { ...BOARDS.us14.board, thickness } }));
      let z = Infinity;
      for (let i = 2; i < h.body.positions.length; i += 3) z = Math.min(z, h.body.positions[i]!);
      return { z, h };
    };
    const thick = deep(6.35), thin = deep(4);
    expect(thin.z - thick.z).toBeCloseTo(6.35 - 4, 1);
    expect(thin.h.warnings.join(' ')).not.toMatch(/cannot be tilted/);
  });

  it('puts a peg as often as asked across a wide holder', () => {
    const p = (pegEvery: number) => buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', count: 6, pegEvery }));
    const xs = (h: Holder) => [...new Set(h.view.pegs.map(([x]) => Math.round(x * 100) / 100))].sort((a, b) => a - b);
    const auto = xs(p(0)), span = (auto[auto.length - 1]! - auto[0]!) / 25.4;
    expect(span).toBeGreaterThanOrEqual(6);
    const ag = auto.slice(1).map((x, i) => Math.round((x - auto[i]!) / 25.4));
    expect(Math.max(...ag)).toBeLessThanOrEqual(4); // automatic never leaves a long plate unsupported
    for (const every of [1, 2, 3, 4]) {
      const c = xs(p(every)), gaps = c.slice(1).map((x, i) => (x - c[i]!) / 25.4);
      expect(c[0]).toBeCloseTo(auto[0]!, 6); expect(c[c.length - 1]).toBeCloseTo(auto[auto.length - 1]!, 6);
      for (const g of gaps) { expect(g).toBeCloseTo(Math.round(g), 6); expect(Math.round(g)).toBeLessThanOrEqual(every); }
      if (every === 1) expect(c.length).toBe(Math.round(span) + 1);
    }
  });

  it('repeats the tool as a rack', () => {
    for (const style of ['hooks', 'loop'] as const) {
      const one = buildHolder(wasm, driver, params(driver, { style, section: 'round' })), three = buildHolder(wasm, driver, params(driver, { style, section: 'round', count: 3 }));
      expect(closed(three.body)).toBe(true);
      expect(three.copies.length).toBe(3);
      expect(three.copies[1]! - three.copies[0]!).toBeGreaterThan(30);
      expect(solid(three.body).decompose().length).toBe(1);
      expect(three.volumeCm3).toBeGreaterThan(one.volumeCm3 * 1.5);
    }
  });

  it('adds raised lettering', () => {
    const label: Pt[][] = [[[0, 0], [3, 0], [3, 1], [0, 1]], [[0.4, 0.3], [0.4, 0.7], [2.6, 0.7], [2.6, 0.3]]];
    for (const o of [{ style: 'hooks' }, { style: 'loop', slot: true }, { style: 'loop', slot: false }] as Partial<Params>[]) {
      const tool = o.style === 'hooks' ? hammer : driver;
      const a = buildHolder(wasm, tool, params(tool, { ...o, section: 'round' })), b = buildHolder(wasm, tool, params(tool, { ...o, section: 'round', label }));
      sound(b);
      if (!o.slot) expect(b.volumeCm3).toBeGreaterThan(a.volumeCm3);
    }
  });
  it('warns when the print does not fit the bed', () => {
    const at = (bed: [number, number, number] | undefined) => buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', count: 4, bed })).warnings.join();
    const [w, d, z] = buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round', count: 4 })).printSize;
    expect(at(undefined)).toBe('');
    expect(at([w + 1, d + 1, z + 1])).toBe('');
    expect(at([d + 1, w + 1, z + 1])).toMatch(/turned about 90/);
    expect(at([w + 1, d - 10, z + 1])).toMatch(/pegs separately/);
    expect(at([w + 1, d + 1, z - 1])).toMatch(/Too big/);
    expect(at([60, 60, 200])).toMatch(/Too big/);
  });
  it('lists every piece of the print', () => {
    const h = buildHolder(wasm, driver, params(driver, { style: 'loop', section: 'round' }));
    expect(h.parts.map((p) => p.name)).toEqual(['Holder', ...h.view.pegs.map((_, i) => (i < h.pegCount / 2 ? 'Hook' : 'Peg'))]);
    expect(h.parts.reduce((s, p) => s + p.mesh.indices.length, 0)).toBe(h.print.indices.length);
    for (const p of h.parts) expect(closed(p.mesh)).toBe(true);
  });
});
