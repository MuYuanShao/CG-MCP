import {requestJson} from '../lib/api';
export type HunanDrug=Record<'platformItemId'|'genericName'|'tradeName'|'dosageForm'|'specification'|'minPackageQty'|'manufacturer'|'insuranceCode'|'approvalNo'|'listingPrice'|'catalogCategory',string>;
export type HunanStatus={enabled:boolean|number;intervalSeconds:number;runId:string|null;publishedRunId:string|null;nextPage:number|null;totalPages:number|null;totalRows:number|null;readRows:number|null;lastError:string|null;lastErrorCode?:string|null;publishedAt?:string|null;publishedRows?:number|null;nextRunAt?:string|null;state?:string;syncState?:string;requested?:boolean|number};
export async function listHunanDrugs(page:number,keyword:string){return (await requestJson<{content:HunanDrug[];totalElements:number;page:number;size:number}>(`/drug-sources/hunan?${new URLSearchParams({page:String(page),keyword})}`)).data;}
export async function hunanStatus(){return (await requestJson<HunanStatus>('/drug-sources/hunan/status')).data;}
export async function hunanDeliveries(){return(await requestJson<{runId:string;instanceId:string;name:string|null;complete:boolean|number;lastError:string|null;nextAttemptAt:string;waitingForPrevious?:boolean|number;paused?:boolean|number;failureCount?:number}[]>('/drug-sources/hunan/deliveries')).data;}
export function resumeHunanDelivery(runId:string,instanceId:string){
 return requestJson<{scheduled:boolean}>(`/drug-sources/hunan/deliveries/${encodeURIComponent(runId)}/${encodeURIComponent(instanceId)}/resume`,{method:'POST'});
}
export async function startHunanSync(){return (await requestJson('/drug-sources/hunan/sync',{method:'POST'})).data;}
export async function saveHunanSync(enabled:boolean,intervalSeconds:number){return (await requestJson('/drug-sources/hunan/settings',{method:'PUT',body:JSON.stringify({enabled,intervalSeconds})})).data;}

export async function findHunanDrugsByCode(code:string,signal?:AbortSignal){
 return (await requestJson<HunanDrug[]>(`/drug-sources/hunan/by-code?${new URLSearchParams({code})}`,{signal})).data;
}
