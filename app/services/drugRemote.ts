import type {DrugIdentifier} from './drugCatalogFields';
import {z} from 'zod';
import { requestJson } from '../lib/api';
import type { DrugCatalogFields } from './drugCatalogFields';
import type {DrugFieldMetadata} from './drugFieldContract';

async function readDrug<T>(path: string, caller?: AbortSignal) {
  const deadline = AbortSignal.timeout(20000);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  try {
    return (await requestJson<T>(path, { signal })).data;
  } catch (error) {
    if (deadline.aborted && signal.reason === deadline.reason) throw new Error('药品查询超时，请稍后重试。');
    throw error;
  }
}
export type DrugSummary = DrugCatalogFields & {
  id: DrugIdentifier;
  hospitalDrugCode: string | null;
  genericName: string;
  tradeName: string | null;
  dosageForm: string | null;
  specification: string | null;
  manufacturer: string | null;
  approvalNo: string | null;
  productCategory: string | null;
  productCategoryLabel?: string | null;
  specialFlags: string | null;
  enabled: boolean | number;
  supplyContractBlocks?: string[];
  catalogReadOnly?: boolean;
};
export type DrugPage = { records: DrugSummary[]; total: number; current: number; pageSize: number };
export function listDrugInstances(signal?: AbortSignal) {
  return readDrug<{ id: string; name: string }[]>('/spd-instances/drug-authorized', signal);
}
const base = (instance: string) => `/spd-instances/${encodeURIComponent(instance)}/drugs`;
export type SupplierStockRow = {drugId:DrugIdentifier;drugCode:string|null;drugName:string|null;spec:string|null;batchNo:string|null;expiryDate:string|null;wholeQuantity:number;splitPackageCount:number;inTransitQuantity:number};
export type SupplierStockPage = {content:SupplierStockRow[];totalElements:number;page:number;size:number;asOf:string;
  summary:{batchCount:number;wholeQuantity:number;splitPackageCount:number;inTransitQuantity:number}};
export type SupplierReturn = {
  supplierDecision?: 'AGREED' | 'DECLINED' | null;
  supplierDecisionReason?: string | null;
  supplierDecidedAt?: string | null;
  dispatched?: boolean | number;
  id:number;returnNumber:string;drugCode:string|null;drugName:string;spec:string|null;unit:string|null;quantity:number;outboundQuantity?:number|null;returnReason:string;status:string;createdAt:string;signedAt:string|null;batchReceiptStatus?:'PARTIAL'|'DISPUTED'|'DISPUTE_CLOSED'|null};
export type SupplierReturnBatch = {
  nearExpiryLastApplicationDate?: string | null;
  id:number;drugName:string;batchNo:string|null;expiryDate:string|null;requestedQuantity:number;
  outboundQuantity:number;unit:string|null;receivedQuantity?:number;disputedQuantity?:number;
};
export type SupplierReturnPage = {content:SupplierReturn[];totalElements:number;page:number;size:number};
export type SupplierReturnDetail = {
  order: SupplierReturn;
  items: {drugCode:string|null;drugName:string;batchNo:string|null;expiryDate:string|null;scannedQuantity:number;unit:string|null;status:string}[];
  applicationLines?: SupplierReturnBatch[];
  dispatches?: {id:number;carrier:string|null;trackingNumber:string|null;handoffNote:string|null;dispatchedAt:string}[];
  receiptLines?: {eventId:number;batchLineId:number;drugName:string;receivedQuantity:number;disputedQuantity:number;
    reason:string|null;resolution:string|null;resolvedAt:string|null;recordedAt:string}[];
  totalItems: number;
  page: number;
  size: number;
};
export function listSupplierStock(instance:string,page:number,keyword:string,signal?:AbortSignal) {
  return readDrug<SupplierStockPage>(`${base(instance)}/inventory?${new URLSearchParams({page:String(page),keyword})}`,signal);
}
export function listSupplierReturns(instance:string,page:number,keyword:string,signal?:AbortSignal) {
  return readDrug<SupplierReturnPage>(`${base(instance)}/returns?${new URLSearchParams({page:String(page),keyword})}`,signal);
}
export async function listPendingSupplierReturns(instance:string,signal?:AbortSignal) {
  const first = await listSupplierReturns(instance,0,'',signal);
  if (!Number.isSafeInteger(first.totalElements) || first.totalElements < 0 || !Number.isSafeInteger(first.size) || first.size <= 0) {
    throw new Error('院方返回的退货分页信息无效');
  }
  const pending = new Map<number,SupplierReturn>();
  const pageCount = Math.ceil(first.totalElements / first.size);
  for (let page = 0; page < Math.max(1,pageCount); page++) {
    const result = page === 0 ? first : await listSupplierReturns(instance,page,'',signal);
    if (result.page !== page || result.size !== first.size || result.totalElements !== first.totalElements) {
      throw new Error('退货记录正在变化，请稍后重新核对');
    }
    for (const order of result.content) {
      if (order.status === 'SHIPPED') pending.set(order.id,order);
    }
  }
  return Array.from(pending.values());
}
export function getSupplierReturn(instance:string,id:DrugIdentifier,page:number,signal?:AbortSignal) {
  return readDrug<SupplierReturnDetail>(`${base(instance)}/returns/${id}?page=${page}`,signal);
}
export type DrugCapabilities = { read: boolean; submit: boolean; contractUpload: boolean; export: boolean; returnSign?: boolean };
export type ReturnSignReceipt = { accepted: boolean; returnId: number; status: 'SIGNED'; signedAt: string; requestKey: string };
export async function decideSupplierReturn(instance: string, id: number, key: string, decision: 'AGREED'|'DECLINED', reason: string) {
  await requestJson(`${base(instance)}/returns/${id}/decision`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ decision, reason }),
    signal: AbortSignal.timeout(20000),
  });
}
export async function signSupplierReturn(instance: string, id: DrugIdentifier, requestKey: string) {
  return (await requestJson<ReturnSignReceipt>(`${base(instance)}/returns/${id}/sign`, {
    method: 'POST', headers: { 'Idempotency-Key': requestKey }, body: JSON.stringify({ confirm: true }),
    signal: AbortSignal.timeout(20000),
  })).data;
}
export type ReturnBatchDecision = {
  batchLineId:number; receivedQuantity:number; disputedQuantity:number; reason?:string;
};
export async function signSupplierReturnBatches(instance:string,id:DrugIdentifier,requestKey:string,lines:ReturnBatchDecision[]) {
  return (await requestJson<{accepted:boolean;returnId:number;status:'PARTIAL'|'DISPUTED'|'SIGNED';recordedAt:string;requestKey:string}>(
    `${base(instance)}/returns/${id}/sign-batches`, {
      method:'POST',headers:{'Idempotency-Key':requestKey},body:JSON.stringify({lines}),signal:AbortSignal.timeout(20000),
    })).data;
}
export function getDrugCapabilities(instance: string, signal?: AbortSignal) {
  return readDrug<DrugCapabilities>(`/spd-instances/${encodeURIComponent(instance)}/drug-capabilities`, signal);
}
export function listDrugs(instance: string, keyword: string, current: number, dosageForm = '', productCategory = '', signal?: AbortSignal) {
  return readDrug<DrugPage>(`${base(instance)}?${new URLSearchParams({ keyword, current: String(current), pageSize: '20', dosageForm, productCategory })}`, signal);
}
export function getDrug(instance: string, id: DrugIdentifier, signal?: AbortSignal) {
  return readDrug<DrugSummary>(`${base(instance)}/${id}`, signal);
}
export function getDrugMetadata(instance: string, signal?: AbortSignal) {
  return readDrug<DrugFieldMetadata & { dosageForms: string[]; productCategories: string[] }>(`${base(instance)}/metadata`, signal);
}
export type DrugCodeMapping = { id: DrugIdentifier; traceCode: string | null; gtin: string | null;
  nationalDrugCode: string | null; nmpaDrugId: string | null; insuranceCode: string | null;
  nonInsurance: boolean | number; status: string; version: number;drugId?:DrugIdentifier|null;
  changeReason?:string|null;replacedBy?:DrugIdentifier|null;conflictStatus?:string|null;lastVerifiedAt?:string|null;createdAt?:string|null;updatedAt?:string|null };
export type DrugCodeMappingHistory=DrugCodeMapping & {mappingId:DrugIdentifier;operatorId?:string|null};
export function getDrugCodeMappings(instance: string, id: DrugIdentifier, signal?: AbortSignal) {
  return readDrug<DrugCodeMapping[]>(`${base(instance)}/${id}/code-mappings`, signal);
}
export function getDrugCodeMappingHistory(instance:string,id:DrugIdentifier,page:number,signal?:AbortSignal){
 return readDrug<{content:DrugCodeMappingHistory[];totalElements:number;page:number;size:number}>(`${base(instance)}/${id}/code-mappings/history?page=${page}&size=20`,signal);
}
export type DrugAdmissionCheck={code:string;name:string;passed:boolean;level:'hard'|'warn';detail:string;action:string;responsibility:string};
export type DrugAdmission={drugId:DrugIdentifier;allPassed:boolean;hasWarnings:boolean;checkedAt:string;includesOrderChecks:boolean;checks:DrugAdmissionCheck[]};
const admissionSchema=z.object({drugId:z.union([z.number().int().positive().refine(Number.isSafeInteger),z.string().regex(/^[1-9]\d*$/)]),allPassed:z.boolean(),hasWarnings:z.boolean(),checkedAt:z.string(),includesOrderChecks:z.literal(false),checks:z.array(z.object({code:z.string().min(1),name:z.string().min(1),passed:z.boolean(),level:z.enum(['hard','warn']),detail:z.string(),action:z.string(),responsibility:z.string()})).min(1)});
export async function getDrugAdmission(instance:string,id:DrugIdentifier,signal?:AbortSignal):Promise<DrugAdmission>{
 const raw=await readDrug<unknown>(`${base(instance)}/${id}/admission`,signal),result=admissionSchema.safeParse(raw);
 if(!result.success||String(result.data.drugId)!==String(id)||!Number.isFinite(Date.parse(result.data.checkedAt))||result.data.allPassed!==!result.data.checks.some(check=>!check.passed&&check.level==='hard')||result.data.hasWarnings!==result.data.checks.some(check=>!check.passed&&check.level==='warn'))throw new Error('院方准入核验响应不完整或与当前品规不一致，请刷新重试。');
 return result.data;
}

export type LicenseHistoryPage = {
  current?: { id: string; category: string; licenseType: string; licenseNo: string|null; issueDate: string|null; expiryDate: string|null; fileName: string|null }[];
  history: { id: string; category: string; licenseType: string; action: string; fileName: string|null; expiryDate: string|null; version: number; recordedAt: string }[];
  alerts: { id: string; category: string; licenseType: string; expiryDate: string; warningLevel: string; daysToExpiry: number; status: string }[];
  totalElements: number;
  page: number;
  size: number;
};

export function getSpdLicenseFile(instance: string, drugId: DrugIdentifier, category: string, id: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ category, id });
  return readDrug<{ contentType: string; content: string }>(`${base(instance)}/${drugId}/license-file?${params}`, signal);
}

type LicenseSnapshot = { current: NonNullable<LicenseHistoryPage['current']>; syncedAt?: string };

export function getLicenseSnapshot(instance: string, id: DrugIdentifier, signal?: AbortSignal) {
  return readDrug<LicenseSnapshot>(`${base(instance)}/${id}/license-snapshot`, signal);
}

export function listLicenseSyncDrugs(instance: string, keyword: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ keyword, page: String(page) });
  return readDrug<DrugPage>(`/spd-instances/${encodeURIComponent(instance)}/license-sync-drugs?${params}`, signal);
}

export function getLicenseDrug(instance: string, id: DrugIdentifier, signal?: AbortSignal) {
  return readDrug<DrugSummary>(`/spd-instances/${encodeURIComponent(instance)}/license-sync-drugs/${encodeURIComponent(id)}`, signal);
}

export async function syncLicenseSnapshot(instance: string, id: DrugIdentifier, signal?: AbortSignal) {
  return (await requestJson<LicenseSnapshot>(`${base(instance)}/${id}/license-snapshot`, { method: 'POST', signal })).data;
}

export function getAdmissionLicenses(instance: string, id: DrugIdentifier, page: number, signal?: AbortSignal) {
  return readDrug<LicenseHistoryPage>(`${base(instance)}/${id}/admission/licenses?page=${page}`, signal);
}
