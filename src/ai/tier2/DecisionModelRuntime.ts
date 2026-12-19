import type { WorkerDecisionRequest, WorkerDecisionResponse } from './decision.worker';
import {
  evaluateUtilityDecision,
  UTILITY_ACTIONS,
  type ActionScore,
  type DecisionOutput,
  type ObservationVector,
  type UtilityAction,
} from './utilityCore';

export {
  evaluateUtilityDecision,
  UTILITY_ACTIONS,
  type ActionScore,
  type DecisionOutput,
  type ObservationVector,
  type UtilityAction,
};

/**
 * Runtime hosting Tier 2 Utility AI evaluation inside a Web Worker when available,
 * with automatic deterministic synchronous fallback for Node/Vitest or restricted browsers.
 */
export class DecisionModelRuntime {
  private worker: Worker | null = null;
  private usingWorker = false;
  private requestSeq = 0;
  private pending = new Map<number, (results: DecisionOutput[]) => void>();
  private latestDecisions = new Map<string, DecisionOutput>();
  private inFlight = false;
  private inFlightSince = 0;
  private lastObservations = new Map<number, ObservationVector[]>();

  constructor(preferWorker = true) {
    if (preferWorker && typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./decision.worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (ev: MessageEvent<WorkerDecisionResponse>) => {
          this.inFlight = false;
          const { requestId, results } = ev.data;
          for (let i = 0; i < results.length; i++) {
            this.latestDecisions.set(results[i].entityId, results[i]);
          }
          const resolve = this.pending.get(requestId);
          if (resolve) {
            this.pending.delete(requestId);
            resolve(results);
          }
        };
        this.worker.onerror = () => {
          // Gracefully degrade to pure synchronous fallback
          this.inFlight = false;
          this.disposeWorker();
        };
        this.usingWorker = true;
      } catch {
        this.worker = null;
        this.usingWorker = false;
      }
    }
  }

  isUsingWorker(): boolean {
    return this.usingWorker && this.worker !== null;
  }

  getLatest(entityId: string): DecisionOutput | undefined {
    return this.latestDecisions.get(entityId);
  }

  /** Evaluates a batch synchronously (always deterministic; used as fallback or in unit tests). */
  evaluateSync(observations: ObservationVector[]): DecisionOutput[] {
    const out: DecisionOutput[] = new Array(observations.length);
    for (let i = 0; i < observations.length; i++) {
      const res = evaluateUtilityDecision(observations[i]);
      this.latestDecisions.set(res.entityId, res);
      out[i] = res;
    }
    return out;
  }

  /**
   * Non-blocking batch submission for the 60 FPS loop.
   * When Worker is active, posts work off the main thread and returns immediately;
   * callers read cached results via `getLatest(entityId)`.
   * When running in sync fallback mode, updates cache directly.
   */
  scheduleBatch(observations: ObservationVector[]): void {
    if (observations.length === 0) return;
    if (this.worker && this.usingWorker) {
      const now = Date.now();
      if (this.inFlight) {
        if (now - this.inFlightSince > 3000) {
          this.inFlight = false;
        } else {
          return;
        }
      }
      this.inFlight = true;
      this.inFlightSince = now;
      const req: WorkerDecisionRequest = {
        requestId: ++this.requestSeq,
        observations,
      };
      this.worker.postMessage(req);
      return;
    }
    this.evaluateSync(observations);
  }

  /** Async batch API returning fresh DecisionOutput[] via Worker or sync fallback. */
  evaluateBatch(observations: ObservationVector[]): Promise<DecisionOutput[]> {
    if (observations.length === 0) return Promise.resolve([]);
    if (this.worker && this.usingWorker) {
      const requestId = ++this.requestSeq;
      this.lastObservations.set(requestId, observations);
      return new Promise<DecisionOutput[]>((resolve) => {
        this.pending.set(requestId, (results) => {
          this.lastObservations.delete(requestId);
          resolve(results);
        });
        this.inFlight = true;
        this.inFlightSince = Date.now();
        const req: WorkerDecisionRequest = { requestId, observations };
        this.worker!.postMessage(req);
      });
    }
    return Promise.resolve(this.evaluateSync(observations));
  }

  clearCache(): void {
    this.latestDecisions.clear();
  }

  private disposeWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
    this.usingWorker = false;
  }

  dispose(): void {
    this.disposeWorker();
    this.inFlight = false;
    this.inFlightSince = 0;
    for (const [reqId, resolve] of this.pending.entries()) {
      const obs = this.lastObservations.get(reqId);
      resolve(obs ? this.evaluateSync(obs) : []);
    }
    this.pending.clear();
    this.lastObservations.clear();
    this.latestDecisions.clear();
  }
}
