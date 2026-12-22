/** 3MF: like STL, but it states its units and keeps every piece as its own object in the slicer. */
import type { Part } from './stl';

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of d) c = CRC[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
async function deflate(d: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
}

export async function zip(files: [name: string, text: string][]): Promise<Blob> {
  const enc = new TextEncoder(), body: Uint8Array<ArrayBuffer>[] = [], index: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const raw = enc.encode(text), data = await deflate(raw), path = enc.encode(name);
    // The fields that the local header and the central directory have in common.
    const common = new DataView(new ArrayBuffer(26));
    common.setUint16(0, 20, true); common.setUint16(4, 8, true); common.setUint16(8, 0x21, true); // version, deflate, 1 Jan 1980
    common.setUint32(10, crc32(raw), true); common.setUint32(14, data.length, true); common.setUint32(18, raw.length, true);
    common.setUint16(22, path.length, true);
    const local = new Uint8Array(30), central = new Uint8Array(46);
    local.set([0x50, 0x4b, 3, 4]); local.set(new Uint8Array(common.buffer), 4);
    central.set([0x50, 0x4b, 1, 2, 20, 0]); central.set(new Uint8Array(common.buffer), 6);
    new DataView(central.buffer).setUint32(42, at, true);
    body.push(local, path, data); index.push(central, path);
    at += local.length + path.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, index.reduce((s, b) => s + b.length, 0), true); end.setUint32(16, at, true);
  return new Blob([...body, ...index, end]);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function modelXml(parts: Part[], title: string): string {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `<metadata name="Title">${esc(title)}</metadata><resources>`];
  parts.forEach(({ name, mesh: { positions: p, indices: t } }, n) => {
    out.push(`<object id="${n + 1}" type="model" name="${esc(name)}"><mesh><vertices>`);
    const f = (i: number) => Number(p[i]!.toFixed(5));
    for (let i = 0; i < p.length; i += 3) out.push(`<vertex x="${f(i)}" y="${f(i + 1)}" z="${f(i + 2)}"/>`);
    out.push('</vertices><triangles>');
    for (let i = 0; i < t.length; i += 3) out.push(`<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`);
    out.push('</triangles></mesh></object>');
  });
  out.push('</resources><build>', ...parts.map((_, n) => `<item objectid="${n + 1}"/>`), '</build></model>');
  return out.join('');
}

export const to3MF = (parts: Part[], title: string): Promise<Blob> => zip([
  ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
  ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
  ['3D/3dmodel.model', modelXml(parts, title)],
]);
