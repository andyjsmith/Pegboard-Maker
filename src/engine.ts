/** Talks to the modelling worker. Only the newest holder request matters, so older ones waiting in line are dropped. */
import EngineWorker from './engine.worker?worker&inline';
import type { Pt } from './geometry';
import type { Holder, Params } from './holder';
import type { TestPiece } from './mount';
import type { Board } from './pegs';
import { getUnit, type Unit } from './units';

export interface TestParams { board: Board; plate: number; pegFit: number; upright: boolean }
type Job = { kind: 'holder'; tool: Pt[]; params: Params } | { kind: 'test'; params: TestParams };
export type Request = Job & { id: number; unit: Unit };
export type Reply = { id: number; result?: Holder | TestPiece; error?: string };
interface Waiting { job: Job; resolve: (r: unknown) => void; reject: (e: Error) => void }

export class Engine {
  private worker = new EngineWorker();
  private id = 0;
  private running: Waiting | null = null;
  private next: Waiting | null = null;
  private tests: Waiting[] = [];

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const done = this.running;
      this.running = null;
      this.pump();
      if (data.error !== undefined) done?.reject(new Error(data.error));
      else done?.resolve(data.result);
    };
    this.worker.onerror = (e) => {
      const done = this.running;
      this.running = null;
      done?.reject(new Error(`The 3D engine stopped: ${e.message || 'unknown error'}. Reload the page.`));
    };
  }

  /** The finished holder, or null when a newer request took its place. */
  holder(tool: Pt[], params: Params): Promise<Holder | null> {
    return new Promise((resolve, reject) => {
      this.next?.resolve(null);
      this.next = { job: { kind: 'holder', tool, params }, resolve: resolve as (r: unknown) => void, reject };
      this.pump();
    });
  }
  testPiece(params: TestParams): Promise<TestPiece> {
    return new Promise((resolve, reject) => {
      this.tests.push({ job: { kind: 'test', params }, resolve: resolve as (r: unknown) => void, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.running) return;
    this.running = this.tests.shift() ?? this.next;
    if (!this.running) return;
    if (this.running === this.next) this.next = null;
    this.worker.postMessage({ ...this.running.job, id: ++this.id, unit: getUnit() } satisfies Request);
  }
}
