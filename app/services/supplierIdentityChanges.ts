import { requestJson } from '../lib/api';
import type { MasterIdentity } from './masterData';
export type IdentityProposal={name:string;legalPerson:string;reason:string;expectedRevision:number};
export type IdentityChange={id:string;request_key:string;phase:string;status:string;last_error?:string;reason:string;created_at:string;before:{name:string;legalPerson:string;creditCode:string};after:{name:string;legalPerson:string};hospitals:{hospital_id:number;hospital_name:string;state:string;last_error?:string;receipt?:{reason?:string}}[];events:{action:string;actor:string;detail:string;created_at:string}[]};
export type IdentityOptions={name:string;identity:MasterIdentity;canApply:boolean;hospitals:{hospitalId:number;hospitalName:string}[]};
const path=(supplier:number)=>`/master-data/suppliers/${supplier}/identity-changes`;
export async function identityOptions(supplier:number){return (await requestJson<IdentityOptions>(`${path(supplier)}/options`)).data;}
export async function identityChanges(supplier:number){return (await requestJson<IdentityChange[]>(path(supplier))).data;}
export async function submitIdentityChange(supplier:number,key:string,body:IdentityProposal){return (await requestJson<IdentityChange>(path(supplier),{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(body)})).data;}
export async function identityChangeAction(supplier:number,id:string,action:'refresh'|'retry'|'cancel',reason?:string){return (await requestJson<IdentityChange>(`${path(supplier)}/${encodeURIComponent(id)}/${action}`,{method:'POST',...(reason?{body:JSON.stringify({reason})}:{})})).data;}
export const identityPhaseLabels:Record<string,string>={DISCOVERING:'核实有效合作医院',PREFLIGHT:'待核实合作',READY:'待投递',UNCERTAIN:'投递结果待核实',PENDING:'院方审批中',VOTING:'逐院审批中',APPROVED:'本院通过，等待跨院确认',APPLYING:'全部通过，逐院生效中',APPLY_UNCERTAIN:'生效结果待核实',APPLIED:'已生效',REJECTING:'结束其他院方申请中',REJECTED:'已驳回',CANCELLED:'已撤回',EXCLUDED:'非有效合作，不纳入本次审批',CONFLICT:'身份或合作范围变化，待核查',BLOCKED:'处理受阻，需核实后重试'};
