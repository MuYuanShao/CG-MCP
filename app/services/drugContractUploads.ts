import type {DrugIdentifier} from './drugCatalogFields';
import { requestFormData, requestJson } from '../lib/api';
export type ContractUploadReceipt = { id: string; uploadKey: string; contractId: number | null; fileName: string | null;
  fileSize: number | null; expiryDate: string | null; accepted: boolean; available: boolean };
const base = (instance: string, drug: DrugIdentifier) => `/spd-instances/${encodeURIComponent(instance)}/drugs/${drug}/contracts/uploads`;
export async function uploadContract(instance: string, drug: DrugIdentifier, key: string, file: File, expiry: string, caller?: AbortSignal, returnDeadline?: string, nearExpiryMonths?: string) {
  const form = new FormData(); form.append('file', file); form.append('expiryDate', expiry);
  if (nearExpiryMonths) form.append('nearExpiryReturnMonths', nearExpiryMonths);
  if (returnDeadline) form.append('returnDeadline', returnDeadline);
  // Allow time to transfer a 10 MiB file before MCP's upstream request completes.
  const deadline = AbortSignal.timeout(120000);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  try {
    return (await requestFormData<ContractUploadReceipt>(base(instance, drug), {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: form, signal,
    })).data;
  } catch (error) {
    // 超时属于结果未定，不能提示“失败”，也不允许换号重传。
    if (deadline.aborted && signal.reason === deadline.reason) throw new Error('上传超时，请按原上传号核实结果，勿重复新建。');
    throw error;
  }
}
export async function lookupContractUpload(instance: string, drug: DrugIdentifier, key: string, caller?: AbortSignal) {
  const deadline = AbortSignal.timeout(40000);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  try {
    return (await requestJson<ContractUploadReceipt>(`${base(instance, drug)}/by-key/${encodeURIComponent(key)}`, { signal })).data;
  } catch (error) {
    if (deadline.aborted && signal.reason === deadline.reason) throw new Error('核实上传结果超时，请保留原上传号并稍后再查。');
    throw error;
  }
}
