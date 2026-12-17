import { requestFormData, requestJson } from '../lib/api';

// 官方机构编码用于识别；内部编号仅保留历史关联，缺少依据时不宣称官网已核验。
export type MasterIdentity = {
  insuranceCode?: string; registrationNumber?: string; creditCode?: string;
  province?: string; district?: string; address?: string; institutionType?: string;
  parentHospitalId?: number | null; testInstitution?: boolean;
  legalPerson?: string; businessScope?: string; deliveryRegion?: string;
  verificationStatus?: 'UNVERIFIED' | 'VERIFIED' | 'FAILED';
  verificationSource?: string; verificationNote?: string; revision: number;
};
export type CooperationTarget = { hospitalId:number; hospitalName:string; hospitalCode:string; instanceId:string; cooperating:boolean|number };
export type CooperationRecord = { id:string; supplierId:number; hospitalId:number; submissionKey:string; status:string; lastError:string|null; receipt:string|null; createdAt:string };
export async function cooperationTargets(supplierId:number){return (await requestJson<CooperationTarget[]>(`/master-data/suppliers/${supplierId}/cooperation-targets`)).data;}
const delegatedQuery=(supplierId?:number)=>supplierId===undefined?'':`?supplierId=${supplierId}`;
export async function cooperationRecords(instance:string,supplierId?:number){return (await requestJson<CooperationRecord[]>(`/spd-instances/${encodeURIComponent(instance)}/cooperation${delegatedQuery(supplierId)}`)).data;}
export async function submitCooperation(instance:string,key:string,application:{supplierId:number;hospitalId:number;reason:string},agreement?:File,delegated=false){
  const body=new FormData();
  body.append('application',new Blob([JSON.stringify(application)],{type:'application/json'}));
  if(agreement)body.append('agreement',agreement);
  return (await requestFormData<{status:string}>(`/spd-instances/${encodeURIComponent(instance)}/cooperation${delegated?'?delegated=true':''}`,{method:'POST',headers:{'Idempotency-Key':key},body})).data;
}
export async function refreshCooperation(instance:string,key:string,supplierId?:number){return (await requestJson(`/spd-instances/${encodeURIComponent(instance)}/cooperation/by-key/${encodeURIComponent(key)}/refresh${delegatedQuery(supplierId)}`,{method:'POST'})).data;}
export async function checkCooperationIdentity(instance:string,supplierId?:number){return (await requestJson<{matches:boolean;differences:{field:string;mcp:string;spd:string}[]}>(`/spd-instances/${encodeURIComponent(instance)}/cooperation/identity-check${delegatedQuery(supplierId)}`)).data;}
export async function hospitalSuppliers(id:number){return (await requestJson<{id:number;code:string;name:string;identity?:MasterIdentity}[]>(`/master-data/hospitals/${id}/suppliers`)).data;}
export const verificationLabels:Record<string,string>={UNVERIFIED:'待核验',VERIFIED:'已核验',FAILED:'核验未通过'};
export const cooperationLabels:Record<string,string>={NOT_ACCEPTED:'院方未受理',RESULT_UNCERTAIN:'提交结果待核实',PENDING:'院方审批中',APPROVED:'合作已通过',REJECTED:'院方已驳回'};

export type CooperationState={state:string;effectiveState:string;effectiveLabel:string;established:boolean;canPurchase:boolean;valid_from?:string;valid_until?:string;reason?:string;plannedValidFrom?:string|null;plannedValidUntil?:string|null;plannedReason?:string|null};
export async function cooperationState(instance:string,supplierId?:number){return (await requestJson<CooperationState>(`/spd-instances/${encodeURIComponent(instance)}/cooperation/state${delegatedQuery(supplierId)}`)).data;}
