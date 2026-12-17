import {requestBlob,requestJson} from '../lib/api';
import type {DrugIdentifier} from './drugCatalogFields';
export type DrugContract={id:DrugIdentifier;fileName:string;fileSize:number|null;contractCode:string|null;expiryDate:string|null;contentType?:string|null;fileSha256?:string|null;createdAt?:string|null};
const base=(instance:string,drug:DrugIdentifier)=>`/spd-instances/${encodeURIComponent(instance)}/drugs/${drug}/contracts`;
export async function listDrugContracts(instance:string,drug:DrugIdentifier,caller?:AbortSignal){
 const deadline=AbortSignal.timeout(25000),signal=caller?AbortSignal.any([caller,deadline]):deadline;
 try{return(await requestJson<DrugContract[]>(base(instance,drug),{signal})).data;}catch(error){if(deadline.aborted&&signal.reason===deadline.reason)throw new Error('读取合同列表超时，请稍后重试。');throw error;}
}
export function downloadDrugContract(instance:string,drug:DrugIdentifier,contract:DrugIdentifier,signal:AbortSignal){return requestBlob(`${base(instance,drug)}/${contract}/content`,signal);}
