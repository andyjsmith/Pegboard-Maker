import { inflateRawSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { longest } from '../src/geometry';
import { FRESH, upgrade } from '../src/settings';
import type { Part } from '../src/stl';
import { to3MF } from '../src/threemf';

const tetra: Part = { name: 'A <b> & "c"', mesh: { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]) } };

/** Reads a zip by its central directory, the way slicers do. */
function unzip(b: Buffer): Record<string, string> {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])), out: Record<string, string> = {};
  let at = b.readUInt32LE(end + 16);
  expect(at + b.readUInt32LE(end + 12)).toBe(end);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    expect(b.readUInt32LE(at)).toBe(0x02014b50);
    const size = b.readUInt32LE(at + 20), n = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42), name = b.toString('utf8', at + 46, at + 46 + n);
    expect(b.readUInt32LE(local)).toBe(0x04034b50);
    const raw = inflateRawSync(b.subarray(local + 30 + b.readUInt16LE(local + 26), local + 30 + n + size));
    expect(crc32(raw)).toBe(b.readUInt32LE(at + 16));
    expect(raw.length).toBe(b.readUInt32LE(at + 24));
    out[name] = raw.toString();
    at += 46 + n;
  }
  return out;
}

describe('3MF', () => {
  it('holds every piece as its own object, in millimeters', async () => {
    const f = unzip(Buffer.from(await (await to3MF([tetra, { ...tetra, name: 'Peg' }], 'Test')).arrayBuffer()));
    expect(Object.keys(f)).toEqual(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']);
    const xml = f['3D/3dmodel.model']!;
    expect(xml).toContain('unit="millimeter"');
    expect(xml.match(/<object /g)).toHaveLength(2);
    expect(xml.match(/<item /g)).toHaveLength(2);
    expect(xml.match(/<vertex /g)).toHaveLength(8);
    expect(xml.match(/<triangle /g)).toHaveLength(8);
    expect(xml).toContain('name="A &#60;b&#62; &#38; &#34;c&#34;"');
  });
});

describe('saved settings', () => {
  it('keeps what is valid and replaces the rest', () => {
    const s = upgrade({ wall: 4.2, plate: 'thick', clearance: NaN, boardId: 'nope', mount: 'fused', style: 'pocket', thick: { us14: 5.8, us316: -1 }, custom: { pitch: 30, hole: '6' }, extra: 1 });
    expect(s).toMatchObject({ wall: 4.2, plate: FRESH.plate, clearance: FRESH.clearance, boardId: 'us14', mount: 'fused', style: 'loop', thick: { us14: 5.8 } });
    expect(s.custom).toEqual({ ...FRESH.custom, pitch: 30 });
    expect('extra' in s).toBe(false);
    for (const bad of [null, 3, 'x', []]) expect(upgrade(bad)).toEqual({ ...FRESH });
  });
});

it('measures a tool end to end', () => {
  expect(longest([[0, 0], [30, 0], [30, 40], [0, 5]])).toBeCloseTo(50);
});
