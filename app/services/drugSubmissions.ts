import type {DrugIdentifier} from './drugCatalogFields';
import { requestFormData, requestJson } from '../lib/api';
import type { DrugCatalogFields } from './drugCatalogFields';
export type SubmissionDraft = DrugCatalogFields & { genericName: string; tradeName?: string; specification: string; manufacturer: string;
  dosageForm?: string; approvalNo?: string; productCategory?: string; purchaseCategory?: string; purchaseUnit?: string; purchasePrice: number };
export type SubmissionReceipt = { id: string; submissionKey: string; pendingId: DrugIdentifier | null; revision: number;
  createdAt: string | number; genericName: string | null; businessStatus: string | null; formalDrugId: DrugIdentifier | null; accepted: boolean;
  parentSubmissionId?: string | null; supersededBy?: string | null; rejectionReason?: string | null };
const base = (instance: string) => `/spd-instances/${encodeURIComponent(instance)}/drug-submissions`;
export type BatchPreviewRow = { rowNumber: number; errors: string[]; draft: SubmissionDraft | null };
export type DrugBatchRow = { rowNumber: number; key: string; draft: SubmissionDraft;
  state: 'queued' | 'uncertain' | 'accepted' | 'rejected' | 'cancelled'; message?: string | null };
export type DrugBatch = { revision: string | null; rows: DrugBatchRow[]; busy: boolean };
const batchBase = (instance: string) => `/spd-instances/${encodeURIComponent(instance)}/drug-submission-batch`;
function submissionSignal(caller?: AbortSignal) {
  const deadline = AbortSignal.timeout(30000);
  return caller ? AbortSignal.any([caller, deadline]) : deadline;
}
async function readSubmission<T>(path: string, caller?: AbortSignal) {
  const signal = submissionSignal(caller);
  try {
    return (await requestJson<T>(path, { signal })).data;
  } catch (error) {
    if (error === signal.reason && error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error('药品申请查询超时，请稍后刷新。');
    }
    throw error;
  }
}
async function requestDrugBatch(path: string, options: RequestInit = {}) {
  const operation = options.method !== undefined;
  // Advancing a row can require two consecutive 15-second SPD-Z requests.
  const deadline = AbortSignal.timeout(operation ? 40000 : 10000);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  try {
    return (await requestJson<DrugBatch>(path, { ...options, signal })).data;
  } catch (error) {
    if (signal.reason === deadline.reason && deadline.aborted) {
      throw new Error(operation ? '批次操作超时，正在重新读取进度。' : '批次进度读取超时，请稍后刷新。');
    }
    throw error;
  }
}
export async function getDrugBatch(instance: string, signal?: AbortSignal) {
  return requestDrugBatch(batchBase(instance), { signal });
}
export async function prepareDrugBatch(instance: string, rows: { rowNumber: number; draft: SubmissionDraft }[], signal: AbortSignal) {
  return requestDrugBatch(batchBase(instance), { method: 'POST', body: JSON.stringify(rows), signal });
}
export async function updateDrugBatch(instance: string, revision: string, action: 'advance' | 'reconcile' | 'cancel' | 'clear', signal: AbortSignal) {
  const path = batchBase(instance) + (action === 'clear' ? '' : '/' + action);
  return requestDrugBatch(path, {
    method: action === 'clear' ? 'DELETE' : 'POST', headers: { 'If-Match': revision }, signal,
  });
}
export async function previewDrugBatch(instance: string, file: File) {
  const body = new FormData();
  body.append('file', file);
  const signal = submissionSignal();
  try {
    return (await requestFormData<{ rows: BatchPreviewRow[] }>(`${base(instance)}/batch-preview`, { method: 'POST', body, signal })).data.rows;
  } catch (error) {
    if (signal.aborted && error === signal.reason) throw new Error('预检超时，请稍后重新预检。');
    throw error;
  }
}
export async function submitDrugWithContract(instance: string, key: string, draft: SubmissionDraft,
  file: File, expiryDate: string, returnDeadline: string, signal: AbortSignal, parent?: { id: string; revision: number }, nearExpiryMonths?: string) {
  const body = new FormData();
  body.append('draft', JSON.stringify(parent ? { draft, expectedRevision: parent.revision } : draft));
  body.append('file', file);
  body.append('expiryDate', expiryDate);
  body.append('returnDeadline', returnDeadline);
  if (nearExpiryMonths) body.append('nearExpiryReturnMonths', nearExpiryMonths);
  return (await requestFormData<SubmissionReceipt>(base(instance) + (parent ? '/' + encodeURIComponent(parent.id) + '/resubmissions/with-contract' : '/with-contract'), {
    method: 'POST', headers: { 'Idempotency-Key': key }, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  })).data;
}

export async function submitDrug(instance: string, key: string, draft: SubmissionDraft, signal?: AbortSignal) {
  return (await requestJson<SubmissionReceipt>(base(instance), { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(draft), signal: submissionSignal(signal) })).data;
}
export async function lookupSubmission(instance: string, key: string, signal?: AbortSignal) {
  const requestSignal = submissionSignal(signal);
  try {
    return (await requestJson<SubmissionReceipt>(`${base(instance)}/by-key/${encodeURIComponent(key)}`, { signal: requestSignal })).data;
  } catch (error) {
    if (error === requestSignal.reason && error instanceof DOMException && error.name === 'TimeoutError') {
      throw new Error('核实提交结果超时，请保留原提交号并稍后再查。');
    }
    throw error;
  }
}
export function listSubmissions(instance: string, current: number, signal?: AbortSignal, status = '') {
  return readSubmission<{ content: SubmissionReceipt[]; totalElements: number }>(`${base(instance)}?current=${current}${status ? `&status=${encodeURIComponent(status)}` : ''}`, signal);
}
export function submissionOptions(instance: string, signal?: AbortSignal) {
  return readSubmission<{ productCategories: { code: string; label: string }[] }>(`${base(instance)}/form-options`, signal);
}
export function getSubmissionDraft(instance: string, id: string, signal?: AbortSignal) {
  return readSubmission<{ receipt: SubmissionReceipt; draft: SubmissionDraft }>(`${base(instance)}/${encodeURIComponent(id)}/draft`, signal);
}
export type SubmissionHistory = { revision: number; action: string; createdAt: string | number; pendingId: number;
  genericName: string; businessStatus: string; formalDrugId: DrugIdentifier | null; rejectionReason?: string | null };
export function getSubmissionHistory(instance: string, id: string, signal?: AbortSignal) {
  return readSubmission<SubmissionHistory[]>(`${base(instance)}/${encodeURIComponent(id)}/history`, signal);
}
export async function resubmitDrug(instance: string, id: string, key: string, expectedRevision: number, draft: SubmissionDraft, signal?: AbortSignal) {
  return (await requestJson<SubmissionReceipt>(`${base(instance)}/${encodeURIComponent(id)}/resubmissions`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ expectedRevision, draft }), signal: submissionSignal(signal),
  })).data;
}
