import { requestJson } from '../lib/api';

type FrontendOperationLogInput = {
  moduleCode: string;
  actionCode: string;
  message: string;
  businessId?: string;
  details?: Record<string, unknown>;
};

export async function recordFrontendOperation(input: FrontendOperationLogInput) {
  try {
    await requestJson<{ saved: boolean }>('/operation-logs', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  } catch {
    // Operation logging must never block the user's primary workflow.
  }
}

export type OperationLogRow = {
  id: string;
  moduleCode: string;
  actionCode: string;
  message: string;
  businessId?: string;
  operatorName?: string;
  createdTime: string;
};

export async function listFrontendOperations(page: number, signal?: AbortSignal) {
  return (await requestJson<{ records: OperationLogRow[]; total: number; size: number }>(
    `/operation-logs?page=${page}`, { signal },
  )).data;
}
