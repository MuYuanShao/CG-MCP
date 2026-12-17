import { useRef, useState } from 'react';
import { useQuery,useMutation,useQueryClient } from '@tanstack/react-query';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import { cooperationTargets,cooperationRecords,submitCooperation,refreshCooperation,checkCooperationIdentity,cooperationLabels,cooperationState } from '../../services/masterData';
import { useFeedback } from '../AppFeedback';
import { createRequestId } from '../../lib/requestId';

type Attempt={key:string;instance:string;hospitalId:number;supplierId:number;reason:string};
function restore(storage:string,supplier:number):{attempt:Attempt|null;error:string}{
 try{const raw=sessionStorage.getItem(storage);if(!raw)return {attempt:null,error:''};const value:Attempt=JSON.parse(raw);
  if(!/^[A-Za-z0-9_-]{16,100}$/.test(value.key)||value.supplierId!==supplier||!Number.isSafeInteger(value.hospitalId)||value.hospitalId<1||!value.instance||typeof value.reason!=='string'||value.reason.trim().length<10)throw new Error();
  return {attempt:value,error:''};
 }catch{return {attempt:null,error:'原合作申请的本地记录无法读取，请先核实本人申请，勿重复提交。'};}
}
/** 原号原文在发送前持久化，关闭弹窗或LAN HTTP下均可恢复。 */
export default function CooperationDialog({supplier,ownerKey,canSubmit,onClose,initialHospital,delegated=false}:{delegated?:boolean;initialHospital?:number;supplier:{id:number;name:string};ownerKey:string;canSubmit:boolean;onClose:()=>void}){
 const {notify,confirm}=useFeedback();const client=useQueryClient();
 const delegatedSupplier=delegated?supplier.id:undefined;
 const storage=`spd-cooperation:${JSON.stringify([ownerKey,supplier.id])}`;
 const [restored]=useState(()=>restore(storage,supplier.id));const [attempt,setAttempt]=useState<Attempt|null>(restored.attempt);
 const [hospitalId,setHospitalId]=useState(restored.attempt?String(restored.attempt.hospitalId):String(initialHospital??''));const [reason,setReason]=useState(restored.attempt?.reason??'');
 const agreementInput=useRef<HTMLInputElement>(null);
 const [agreement,setAgreement]=useState<File>();
 const [storageError,setStorageError]=useState(restored.error);
 const targets=useQuery({queryKey:['cooperation-targets',ownerKey,supplier.id],queryFn:()=>cooperationTargets(supplier.id),refetchInterval:10000});
 const target=targets.isSuccess?targets.data.find(h=>String(h.hospitalId)===hospitalId):undefined;
 const scopeMatches=!!target&&(!attempt||target.instanceId===attempt.instance&&target.hospitalId===attempt.hospitalId);
 const records=useQuery({queryKey:['cooperation-records',ownerKey,target?.instanceId,delegatedSupplier],queryFn:()=>cooperationRecords(target!.instanceId,delegatedSupplier),enabled:scopeMatches,refetchInterval:10000});
 const lifecycle=useQuery({queryKey:['cooperation-state',ownerKey,target?.instanceId,delegatedSupplier],queryFn:()=>cooperationState(target!.instanceId,delegatedSupplier),enabled:scopeMatches,refetchInterval:10000});
 const hospitalRecords=records.data?.filter(r=>r.hospitalId===target?.hospitalId&&r.supplierId===supplier.id)??[];
 const currentRecord=hospitalRecords.find(r=>r.submissionKey===attempt?.key);
 const accepted=!!currentRecord&&['PENDING','APPROVED','REJECTED','NOT_ACCEPTED'].includes(currentRecord.status);
 const refresh=()=>{void client.invalidateQueries({queryKey:['cooperation-records',ownerKey]});void client.invalidateQueries({queryKey:['supplier-hospital-relations']});void client.invalidateQueries({queryKey:['cooperation-targets',ownerKey]});};
 const submit=useMutation({mutationFn:(value:Attempt)=>submitCooperation(value.instance,value.key,{supplierId:value.supplierId,hospitalId:value.hospitalId,reason:value.reason},agreement,...(delegated?[true]:[])),onSuccess:receipt=>{notify.success(receipt.status==='APPROVED'?'合作已通过，仍须分别校验药品和证照准入':receipt.status==='REJECTED'?'院方已驳回该申请，请查看审批反馈':'院方已受理合作申请，请等待SPD-Z审批');refresh();},onError:e=>{notify.error(e.message);refresh();}});
 const sync=useMutation({mutationFn:(key:string)=>refreshCooperation(target!.instanceId,key,delegatedSupplier),onSuccess:()=>{notify.success('合作审批结果已更新');refresh();},onError:e=>notify.error(e.message)});
 const compare=useMutation({mutationFn:()=>checkCooperationIdentity(target!.instanceId,delegatedSupplier),onError:e=>notify.error(e.message)});
 const missingRequirements=[
  !canSubmit?'当前账号没有合作申报权限':null,
  !target?'选择申请医院':null,
  !attempt&&!agreement?'选择该医院的供应协议 PDF':null,
  reason.trim().length<10?'填写至少 10 字的合作申请说明':null,
 ].filter(Boolean);
 const [validationAttempted,setValidationAttempted]=useState(false);
 function send(){
  if(submit.isPending||accepted)return;
  if(missingRequirements.length){
   setValidationAttempted(true);
   notify.error(missingRequirements.join('；'));
   return;
  }
  if(storageError||!scopeMatches||!target){
   notify.error(storageError||'原申请的医院或身份绑定已变化，请核实后重试');
   return;
  }
  try{const value=attempt??{key:createRequestId(),instance:target.instanceId,hospitalId:target.hospitalId,supplierId:supplier.id,reason:reason.trim()};
   sessionStorage.setItem(storage,JSON.stringify(value));setAttempt(value);submit.mutate(value);
  }catch{setStorageError('无法生成或保存原申请号，申请未发送。请检查浏览器会话存储。');}
 }
 function another(){try{sessionStorage.removeItem(storage);setAttempt(null);setHospitalId('');setReason('');setAgreement(undefined);setStorageError('');submit.reset();compare.reset();}catch{setStorageError('无法清理本地申请记录，请检查浏览器存储。');}}
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{supplier.name} · 绑定医院</DialogTitle><DialogDescription>{delegated&&'以管理员身份代该企业提交。'}新增合作由对应医院在SPD-Z审核，合作通过后仍需满足药品授权、合同及证照要求。</DialogDescription></DialogHeader>
 <label>申请医院<select aria-label="申请医院" className="block w-full border rounded p-2" value={hospitalId} disabled={!!attempt} onChange={e=>{setHospitalId(e.target.value);setAgreement(undefined);compare.reset();}}><option value="">请选择医院</option>{targets.data?.map(h=><option key={h.hospitalId} value={h.hospitalId}>{h.hospitalName}（{h.cooperating?'已有合作':'尚未合作'}）</option>)}</select></label>
 {targets.isPending&&<p>正在读取可申请医院…</p>}{targets.isError&&<p role="alert">{targets.error.message}</p>}{targets.data?.length===0&&<p>当前账号尚无可申请医院的身份绑定，请联系接入管理员核对医院和企业映射。</p>}
 {attempt&&!scopeMatches&&targets.isSuccess&&<p role="alert">原申请医院或身份绑定已变化，已暂停重试，请管理员核对；不会改投其他医院。</p>}
 {lifecycle.isPending&&target&&<p>正在核实院方合作状态…</p>}{lifecycle.isError&&target&&<p role="alert">合作状态核实失败：{lifecycle.error.message}</p>}{lifecycle.isSuccess&&<div className="space-y-1">
  <p>院方合作状态：{lifecycle.data.effectiveLabel}</p>
  {lifecycle.data.established&&(lifecycle.data.valid_from||lifecycle.data.valid_until)&&
   <p>有效期：{lifecycle.data.valid_from||'未限定'} 至 {lifecycle.data.valid_until||'未限定'}</p>}
  {lifecycle.data.established&&lifecycle.data.reason&&<p>院方原因：{lifecycle.data.reason}</p>}
  {(lifecycle.data.plannedValidFrom||lifecycle.data.plannedValidUntil)&&
   <p>拟定有效期：{lifecycle.data.plannedValidFrom||'未限定'} 至 {lifecycle.data.plannedValidUntil||'未限定'}（审批通过后生效）</p>}
  {lifecycle.data.plannedReason&&<p>拟定原因：{lifecycle.data.plannedReason}</p>}
  {lifecycle.data.established&&!lifecycle.data.canPurchase&&<p>新采购受限，原订单继续履约。</p>}
 </div>}
 <label>合作申请说明（至少 10 字）<textarea aria-label="合作申请说明" className="block border rounded p-2 w-full" rows={3} value={reason} disabled={!!attempt} maxLength={500} onChange={e=>setReason(e.target.value)}/></label>
 <div className="space-y-2">
  <p className="text-sm">该医院的供应协议 PDF（最多 10 MiB）</p>
  <input ref={agreementInput} hidden type="file" accept=".pdf,application/pdf" onChange={event=>{
   const file=event.target.files?.[0];
   event.target.value='';
   if(file&&(!file.name.toLowerCase().endsWith('.pdf')||file.size>10*1024*1024)){
    notify.error('请选择不超过 10 MiB 的供应协议 PDF');
    setAgreement(undefined);
    return;
   }
   setAgreement(file);
  }}/>
  <Button type="button" variant="outline" disabled={!canSubmit||!scopeMatches||accepted||submit.isPending} onClick={()=>agreementInput.current?.click()}>选择文件</Button>
  <span className="ml-2 break-all text-sm" aria-live="polite">{agreement?.name??(attempt?'重试沿用已保存的协议，也可重新选择原文件':'未选择文件')}</span>
 </div>
 <p className="text-sm text-muted-foreground">申请号：{attempt?.key??'提交时生成并保存'}。提交结果不确定时，使用原申请号核实。</p>
 {storageError&&<div><p role="alert">{storageError}</p><Button variant="outline" onClick={async()=>{if(await confirm({title:'清理本地暂存申请',description:'这只清理无法读取的本地记录，不撤销院方申请。请先从本人申请记录核实原结果，避免重复提交。',confirmText:'已核实，清理暂存'}))another();}}>核实后清理本地暂存</Button></div>}
 <Button variant="outline" disabled={!target||!scopeMatches||compare.isPending} onClick={()=>compare.mutate()}>核对两端医院资料</Button>
 {compare.data&&<p role="status">{compare.data.matches?'两端医院身份字段一致':`两端资料存在差异：${compare.data.differences.map(d=>`${d.field}（MCP：${d.mcp||'空'}；SPD-Z：${d.spd||'空'}）`).join('；')}`}</p>}
 {validationAttempted&&missingRequirements.length>0&&<p className="text-sm text-destructive" role="alert">提交前请确认：{missingRequirements.join('；')}。</p>}
 <div className="flex flex-wrap gap-2"><Button disabled={submit.isPending||accepted||Boolean(attempt&&targets.isPending)} onClick={send}>{submit.isPending?'正在提交…':accepted?(cooperationLabels[currentRecord!.status]??'已受理'):attempt?'使用原申请号重试':'提交院方审批'}</Button>
 {attempt&&scopeMatches&&<Button variant="outline" disabled={sync.isPending||submit.isPending} onClick={()=>sync.mutate(attempt.key)}>核实原申请结果</Button>}
 {accepted&&<Button variant="outline" onClick={another}>{['REJECTED','NOT_ACCEPTED'].includes(currentRecord!.status)?'修正后重新申请':'申请其他医院'}</Button>}</div>
 {target&&<div className="overflow-x-auto max-h-72"><table className="w-full text-sm"><thead><tr><th>申请号</th><th>状态</th><th>院方核验</th><th>审批反馈</th><th>操作</th></tr></thead><tbody>{records.isSuccess&&hospitalRecords.map(r=>{let receipt:{reason?:string;approval_step?:number;total_steps?:number;verificationStatus?:string}={};try{receipt=r.receipt?JSON.parse(r.receipt):{};}catch{/* 服务端核实损坏回执。 */}return <tr key={r.id}><td className="p-2 break-all">{r.submissionKey}</td><td>{cooperationLabels[r.status]??r.status}</td><td>{receipt.verificationStatus==="VERIFIED"?"已核验":receipt.verificationStatus==="FAILED"?"核验未通过":receipt.verificationStatus==="UNVERIFIED"?"待核验":"未记录"}</td><td>{receipt.reason||r.lastError||(receipt.total_steps?`第${receipt.approval_step}/${receipt.total_steps}步`:'—')}</td><td><Button variant="outline" disabled={sync.isPending} onClick={()=>sync.mutate(r.submissionKey)}>核实审批结果</Button></td></tr>;})}</tbody></table>{records.isPending&&<p>正在读取申请…</p>}{records.isError&&<p role="alert">{records.error.message}</p>}{records.isSuccess&&hospitalRecords.length===0&&<p>暂无本人合作申请。</p>}</div>}
 </DialogContent></Dialog>;
}
