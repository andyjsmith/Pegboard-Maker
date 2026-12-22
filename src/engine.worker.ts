/** Runs the solid modelling off the main thread, so dragging and typing stay smooth. */
import Module, { type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Reply, Request } from './engine';
import { buildHolder } from './holder';
import { buildTestPiece } from './mount';
import { setUnit } from './units';

const port = self as unknown as { postMessage(m: Reply, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<Request>) => void) | null };
let wasm: Promise<ManifoldToplevel> | null = null;
const start = () => (wasm ??= Module({ locateFile: () => wasmUrl }).then((m) => { m.setup(); return m; }));

port.onmessage = async ({ data }) => {
  let engine: ManifoldToplevel;
  try {
    engine = await start();
  } catch {
    port.postMessage({ id: data.id, error: 'The 3D engine could not start. Try a current version of Chrome, Edge, Firefox or Safari.' });
    return;
  }
  try {
    setUnit(data.unit); // warnings mention sizes
    const result = data.kind === 'holder' ? buildHolder(engine, data.tool, data.params) : buildTestPiece(engine, data.params);
    port.postMessage({ id: data.id, result });
  } catch (e) {
    port.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
