/** Tracing takes up to a second, so it runs beside the page. */
import { runTrace, type TraceJob } from './trace';

const port = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<TraceJob & { id: number }>) => void) | null };
port.onmessage = ({ data }) => {
  try {
    port.postMessage({ id: data.id, ring: runTrace(data) });
  } catch (e) {
    port.postMessage({ id: data.id, error: String(e) });
  }
};
