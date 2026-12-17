import { requestJson } from '../lib/api';
import type { SubmissionDraft } from './drugSubmissions';
const base=(instance:string)=>`/spd-instances/${encodeURIComponent(instance)}/drug-sync`;
export type DrugSyncSettings={defaultDelaySeconds:number;pollSeconds:number};
export type DrugSyncJob={id:string;requestKey:string;state:string;dueAt:string;receipt:string|null;errorCode:string|null;createdAt:string};
export async function getDrugSyncSettings(instance:string){return (await requestJson<DrugSyncSettings>(base(instance)+'/settings')).data;}
export async function saveDrugSyncSettings(instance:string,value:DrugSyncSettings){return (await requestJson<DrugSyncSettings>(base(instance)+'/settings',{method:'PUT',body:JSON.stringify(value)})).data;}
export async function listDrugSyncJobs(instance:string){return (await requestJson<DrugSyncJob[]>(base(instance)+'/jobs')).data;}
export async function scheduleDrug(instance:string,requestKey:string,draft:SubmissionDraft,runAt?:string){return (await requestJson<{id:string;requestKey:string}>(base(instance)+'/jobs',{method:'POST',body:JSON.stringify({requestKey,draft,runAt})})).data;}
export async function changeDrugSyncTime(instance:string,id:string,runAt:string){return (await requestJson(base(instance)+`/jobs/${encodeURIComponent(id)}/schedule`,{method:'PUT',body:JSON.stringify({runAt})})).data;}
export async function cancelDrugSync(instance:string,id:string){return (await requestJson(base(instance)+`/jobs/${encodeURIComponent(id)}/cancel`,{method:'POST'})).data;}
export async function resumeDrugSync(instance:string,id:string){return (await requestJson(base(instance)+`/jobs/${encodeURIComponent(id)}/resume`,{method:'POST'})).data;}
