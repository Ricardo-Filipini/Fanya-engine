import { evaluateUtilityDecision, type DecisionOutput, type ObservationVector } from './utilityCore';

export interface WorkerDecisionRequest {
  requestId: number;
  observations: ObservationVector[];
}

export interface WorkerDecisionResponse {
  requestId: number;
  results: DecisionOutput[];
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<WorkerDecisionRequest>) => {
  const { requestId, observations } = event.data;
  const results: DecisionOutput[] = new Array(observations.length);
  for (let i = 0; i < observations.length; i++) {
    results[i] = evaluateUtilityDecision(observations[i]);
  }
  const response: WorkerDecisionResponse = { requestId, results };
  workerScope.postMessage(response);
};
