import type {DrugIdentifier} from './drugCatalogFields';
import {requestJson,requestBlob} from '../lib/api';
import type {DrugFieldMetadata} from './drugFieldContract';
export type UnifiedDrugRow={key:string;source:'HUNAN'|'HOSPITAL';publishedRunId?:string;hospitalName?:string;instanceId:string|null;drugId:DrugIdentifier|null;values:Record<string,unknown>};
export type UnifiedDrugPage={records:UnifiedDrugRow[];total:number;hospitalRecords:number;hunanRecords:number;page:number;pageSize:number;sourcePublishedRunId?:string;hospitalScope?:'ADMIN'|'SUPPLIER';hospitals?:{id:string;name:string}[]};
export type DrugCatalogFilters={manufacturer:string;approvalNo:string;insuranceCode:string;dosageForm:string;specification:string;state:string};
export const emptyCatalogFilters:DrugCatalogFilters={manufacturer:'',approvalNo:'',insuranceCode:'',dosageForm:'',specification:'',state:'ALL'};
export type DrugSelection={source:'HUNAN'|'HOSPITAL';instanceId?:string;drugId?:DrugIdentifier;platformItemId?:string;catalogCategory?:string;publishedRunId?:string};
export function selectDrug(row:UnifiedDrugRow):DrugSelection{return row.source==='HUNAN'?{source:row.source,platformItemId:String(row.values.platformItemId),catalogCategory:String(row.values.catalogCategory??''),publishedRunId:row.publishedRunId}:{source:row.source,instanceId:row.instanceId!,drugId:row.drugId!};}
export function exportSelectedDrugs(selections:DrugSelection[],signal?:AbortSignal){return requestBlob('/drug-catalog/export',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({selections})});}
export type DrugEditReceipt={id:string;submissionKey:string;drugId:DrugIdentifier;businessStatus:'PENDING'|'APPROVED'|'REJECTED';accepted:boolean;createdAt?:string;applicantId?:DrugIdentifier;baseHash?:string;beforeValues?:Record<string,unknown>|null;changes?:Record<string,unknown>;decidedAt?:string|null;decidedBy?:DrugIdentifier|null;decisionDetail?:string|null};
export type DrugEditForm={expectedHash:string;values:Record<string,unknown>;pending:boolean;metadata:DrugFieldMetadata};
const editBase=(instance:string)=>`/spd-instances/${encodeURIComponent(instance)}/drug-submissions/edits`;
function editSignal(caller?:AbortSignal){const deadline=AbortSignal.timeout(30000);return caller?AbortSignal.any([caller,deadline]):deadline;}
export async function getDrugEditForm(instance:string,id:DrugIdentifier,signal?:AbortSignal){return(await requestJson<DrugEditForm>(`${editBase(instance)}/${id}`,{signal:editSignal(signal)})).data;}
export async function submitDrugEdit(instance:string,id:DrugIdentifier,key:string,command:{expectedHash:string;changes:Record<string,unknown>},signal?:AbortSignal){return(await requestJson<DrugEditReceipt>(`${editBase(instance)}/${id}`,{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(command),signal:editSignal(signal)})).data;}
export async function lookupDrugEdit(instance:string,key:string,signal?:AbortSignal){return(await requestJson<DrugEditReceipt>(`${editBase(instance)}/by-key/${encodeURIComponent(key)}`,{signal:editSignal(signal)})).data;}
export async function listUnifiedDrugs(page:number,keyword:string,origin:string,signal?:AbortSignal,filters:DrugCatalogFilters=emptyCatalogFilters,hospitalId?:string){
 const deadline=AbortSignal.timeout(45000),combined=signal?AbortSignal.any([signal,deadline]):deadline;
 const params=new URLSearchParams({page:String(page),keyword,origin});
 if(origin==='HOSPITAL'&&hospitalId)params.set('hospitalId',hospitalId);
 Object.entries(filters).forEach(([key,value])=>{if(value&&value!=='ALL')params.set(key,value);});
 try{return(await requestJson<UnifiedDrugPage>(`/drug-catalog?${params}`,{signal:combined})).data;}
 catch(error){if(deadline.aborted&&combined.reason===deadline.reason)throw new Error('目录汇总超时，请稍后重试');throw error;}
}
