import type {DrugIdentifier} from '../../services/drugCatalogFields';
import {useState,useEffect,useRef,useLayoutEffect} from 'react';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {getDrugCapabilities} from '../../services/drugRemote';
import {getDrugEditForm,submitDrugEdit,lookupDrugEdit,type DrugEditReceipt} from '../../services/unifiedDrugCatalog';
import {drugFieldLabels} from '../../services/drugCatalogFields';
import {createRequestId} from '../../lib/requestId';
import {ApiError} from '../../lib/api';
import {useFeedback} from '../AppFeedback';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '../ui/dialog';
import {Button} from '../ui/button';import {Input} from '../ui/input';
import DrugEditReceiptDetails from './DrugEditReceiptDetails';
import {fieldInputConstraints,sameDrugFieldValue} from '../../services/drugFieldContract';

type Attempt={key:string;expectedHash:string;changes:Record<string,unknown>;uncertain?:boolean};
function restore(storage:string):{attempt:Attempt|null;error:string}{
 try{
  const raw=sessionStorage.getItem(storage);if(raw===null)return {attempt:null,error:''};
  const value=JSON.parse(raw);
  if(!value||typeof value.key!=='string'||!/^[A-Za-z0-9_-]{16,100}$/.test(value.key)||typeof value.expectedHash!=='string'||!/^[a-f0-9]{64}$/.test(value.expectedHash)||!value.changes||Array.isArray(value.changes)||typeof value.changes!=='object'||!Object.keys(value.changes).length)throw new Error();
  // 已确认未受理的旧请求不再锁定编辑页，重新读取最新版本。
  if(value.uncertain===false)return {attempt:null,error:''};
  return {attempt:{...value,uncertain:true},error:''};
 }catch{return {attempt:null,error:'原修改请求记录无法读取。请保留会话数据并核实原提交号，当前禁止新建申请。'};}
}
function validateReceipt(value:DrugEditReceipt,key:string,id:DrugIdentifier){
 if(!value?.accepted||value.submissionKey!==key||String(value.drugId)!==String(id)||!['PENDING','APPROVED','REJECTED'].includes(value.businessStatus))throw new Error('修改回执与原申请不一致，请按原号继续核实');
 return value;
}
const dictionaries:Record<string,string>={purchaseCategory:'PURCHASE_CATEGORY',purchaseUnit:'PURCHASE_UNIT',listingStatus:'LISTING_STATUS',insuranceCategory:'INSURANCE_CATEGORY',consistencyEvaluation:'CONSISTENCY_EVALUATION',storageCondition:'STORAGE_CONDITION',prescriptionType:'PRESCRIPTION_TYPE',minDosageUnit:'MIN_UNIT',packagingMaterial:'PACKAGING_MATERIAL'};
export default function DrugEditDialog({instance,id,ownerKey,onClose,onSubmitted}:{instance:string;id:DrugIdentifier;ownerKey:string;onClose:()=>void;onSubmitted:()=>void}){
 const {notify}=useFeedback(),storage=`drug-edit:${ownerKey}:${instance}:${id}`;
 const client=useQueryClient();
 const [initial]=useState(()=>restore(storage));
 const [storageError,setStorageError]=useState(initial.error);
 const [attempt,setAttempt]=useState<Attempt|null>(initial.attempt);
 const [changes,setChanges]=useState<Record<string,unknown>>({}),[receipt,setReceipt]=useState<DrugEditReceipt|null>(null);
 const form=useQuery({queryKey:['drug-edit-form',ownerKey,instance,id],queryFn:({signal})=>getDrugEditForm(instance,id,signal),retry:false,staleTime:0});
 const capability=useQuery({queryKey:['drug-edit-capability',ownerKey,instance],queryFn:({signal})=>getDrugCapabilities(instance,signal),retry:false,staleTime:0});
 const active=useRef<AbortController|null>(null);
 const read=useQuery({queryKey:['drug-edit-receipt',ownerKey,instance,attempt?.key],queryFn:async({signal})=>validateReceipt(await lookupDrugEdit(instance,attempt!.key,signal),attempt!.key,id),enabled:!!attempt?.uncertain&&!active.current,retry:false,refetchInterval:q=>!q.state.data||q.state.data.businessStatus==='PENDING'?10000:false});
 const current=read.isError?null:read.data??receipt;
 const hasAccepted=!!(read.data?.accepted||receipt?.accepted);

 useLayoutEffect(()=>()=>active.current?.abort(),[storage]);
 const refreshed=useRef(false);
 useEffect(()=>{if(current?.businessStatus==='APPROVED'&&!refreshed.current){refreshed.current=true;onSubmitted();}},[current?.businessStatus,onSubmitted]);
 const send=useMutation({mutationFn:async({value,previouslyUncertain,controller}:{value:Attempt;previouslyUncertain:boolean;controller:AbortController})=>{
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]);
  if(previouslyUncertain){try{return validateReceipt(await lookupDrugEdit(instance,value.key,signal),value.key,id);}catch(error){if(!(error instanceof ApiError)||error.status!==404)throw error;}}
  signal.throwIfAborted();
  return validateReceipt(await submitDrugEdit(instance,id,value.key,{expectedHash:value.expectedHash,changes:value.changes},signal),value.key,id);
 },retry:false,onSuccess:(value,request)=>{if(request.controller.signal.aborted)return;setReceipt(value);client.setQueryData(['drug-edit-receipt',ownerKey,instance,request.value.key],value);notify.success('药品修改申请已受理，请查看院方审批状态');onSubmitted();},onError:async(error,request)=>{
  if(!request.controller.signal.aborted)notify.error(error.message);
  let rejectedNow=error instanceof ApiError&&[400,403,413].includes(error.status);
  if(!request.previouslyUncertain&&error instanceof ApiError&&error.status===409){
   try{const found=validateReceipt(await lookupDrugEdit(instance,request.value.key,AbortSignal.any([request.controller.signal,AbortSignal.timeout(30000)])),request.value.key,id);if(!request.controller.signal.aborted){setReceipt(found);client.setQueryData(['drug-edit-receipt',ownerKey,instance,request.value.key],found);}}
   catch(lookupError){rejectedNow=lookupError instanceof ApiError&&lookupError.status===404;}
  }
  if(!request.controller.signal.aborted&&!request.previouslyUncertain&&rejectedNow){
   // 首次提交被明确拒绝，保留本次输入供用户修正。版本冲突需重新加载。
   if(error instanceof ApiError&&error.status!==409){
    try{sessionStorage.removeItem(storage);setAttempt(null);}catch{setStorageError('无法清理原请求，请保留原提交号核实');}
    return;
   }
   const rejected={...request.value,uncertain:false};setAttempt(rejected);
   try{sessionStorage.setItem(storage,JSON.stringify(rejected));}catch{setStorageError('原请求状态无法保存，请保留原提交号继续核实');}
  }
 },onSettled:(_value,_error,request)=>{if(active.current===request.controller)active.current=null;}});
 const contractReady=form.isSuccess&&Array.isArray(form.data.metadata?.draftFields)&&form.data.metadata.draftFields.length>0;
 const canSubmit=!initial.error&&contractReady&&capability.isSuccess&&!capability.isFetching&&capability.data.submit;
 const locked=!!attempt||form.isFetching||send.isPending||!canSubmit||!!form.data?.pending;
 const definiteFailure=attempt?.uncertain===false&&!hasAccepted;
 const terminal=current&&['APPROVED','REJECTED'].includes(current.businessStatus);
 function submit(e:React.FormEvent){e.preventDefault();if(!canSubmit||!form.isSuccess||form.isFetching||send.isPending||active.current||hasAccepted||(!attempt&&form.data.pending))return;
  const patch=Object.fromEntries(Object.entries(changes).filter(([k,v])=>!sameDrugFieldValue(form.data.metadata.draftFields.find(field=>field.name===k)?.type,v,form.data.values[k])));
  if(!attempt&&!Object.keys(patch).length){notify.error('请先修改药品资料');return;}
  try{
   const value={...(attempt??{key:createRequestId(),expectedHash:form.data.expectedHash,changes:patch}),uncertain:true};
   sessionStorage.setItem(storage,JSON.stringify(value));setAttempt(value);setStorageError('');
   const controller=new AbortController();active.current=controller;
   send.mutate({value,previouslyUncertain:!!attempt?.uncertain,controller});
  }catch{setStorageError('无法生成或保存原请求号，申请未发送。请检查会话存储后重试');}
 }
 function reload(){if((!terminal&&!definiteFailure)||active.current||read.isFetching)return;try{sessionStorage.removeItem(storage);setAttempt(null);setReceipt(null);setChanges({});setStorageError('');refreshed.current=false;send.reset();void form.refetch();}catch{setStorageError('无法清理原请求，请保留原提交号核实');}}
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="max-h-[85vh] sm:max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>编辑药品</DialogTitle><DialogDescription>修改提交SPD-Z药品编辑审批，通过后更新原药品；审批前正式目录保留原值。</DialogDescription></DialogHeader>
  {(form.isPending||form.isFetching)&&<p>正在加载最新药品资料…</p>}{(form.error||capability.error)&&<p role="alert">{form.error?.message??capability.error?.message}</p>}
  {form.isSuccess&&!contractReady&&<p role="alert">院方字段契约不可用，请更新并重启院方服务后再编辑。</p>}
  {form.isSuccess&&!form.isFetching&&<form onSubmit={submit} className="space-y-4">
   {form.data.pending&&!attempt&&<p role="alert">该药品已有待处理修改，请先在SPD-Z完成或驳回原申请。</p>}
   <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2">{form.data.metadata?.draftFields?.map(field=>{
    const key=field.name,required=field.required??['genericName','specification','manufacturer','purchasePrice'].includes(key);
    const values={...form.data.values,...changes,...attempt?.changes};const value=values[key];
    const choices=key==='productCategory'?(form.data.metadata.draftProductCategoryOptions??form.data.metadata.productCategoryOptions?.filter(v=>v.enabled!==false))?.map(v=>({code:v.code,label:v.label})):(field.values??form.data.metadata.dictionaries?.[field.dictionaryType??dictionaries[key]??''])?.map(v=>({code:v,label:v}));
    return <label key={key} className="space-y-1 text-sm"><span>{drugFieldLabels[key]??key}{required?' *':''}</span>
     {choices?<select aria-label={drugFieldLabels[key]??key} required={required} className="w-full rounded border p-2" value={value==null?'':String(value)} onChange={e=>setChanges(v=>({...v,[key]:e.target.value||null}))}>{field.nullable!==false&&<option value="">未维护</option>}{value!=null&&String(value)!==''&&!choices.some(c=>c.code===String(value))&&<option value={String(value)} disabled>{String(value)}（历史值，未启用）</option>}{choices.map(c=><option key={c.code} value={c.code}>{c.label}</option>)}</select>:
      field.type==='Boolean'?<select aria-label={drugFieldLabels[key]??key} required={required} className="w-full rounded border p-2" value={value==null?'':String(value)} onChange={e=>setChanges(v=>({...v,[key]:e.target.value===''?null:e.target.value==='true'}))}>{field.nullable!==false&&<option value="">未维护</option>}<option value="true">是</option><option value="false">否</option></select>:
      <Input aria-label={drugFieldLabels[key]??key} {...fieldInputConstraints(field)} required={required} type={field.type==='LocalDate'?'date':['BigDecimal','Integer'].includes(field.type)?'number':'text'} value={value==null?'':String(value)} onChange={e=>setChanges(v=>({...v,[key]:e.target.value===''?null:field.type==='Integer'?e.target.valueAsNumber:e.target.value}))}/>}</label>;
   })}</fieldset>
   {!canSubmit&&<p role="alert">当前账号未获此医院的药品资料提交权限。</p>}
   {attempt&&!definiteFailure&&<p className="break-all text-sm">原提交号：{attempt.key}。结果不明确时保留此号核实，请勿重复新建。</p>}
   {current&&<p role="status">{current.businessStatus==='APPROVED'?'审批通过，已更新原药品':current.businessStatus==='REJECTED'?'院方已驳回，原药品保持不变':'已受理，等待SPD-Z药品编辑审批'}</p>}
   {current&&<DrugEditReceiptDetails value={current}/>}
   {(send.error||storageError)&&<p role="alert">{storageError||send.error?.message}</p>}
   {read.isError&&attempt?.uncertain&&!current?.accepted&&<p role="alert">{read.error.message}；未查到结果不代表提交失败，请用原号继续核实。</p>}
   <div className="flex flex-wrap gap-3"><Button type="submit" disabled={definiteFailure||!canSubmit||form.isFetching||send.isPending||hasAccepted||(!attempt&&form.data.pending)}>{send.isPending?'提交中…':attempt?'用原提交号重试':'提交修改申请'}</Button>{attempt&&!definiteFailure&&<Button type="button" variant="outline" disabled={read.isFetching} onClick={()=>void read.refetch()}>核实修改结果</Button>}{(terminal||definiteFailure)&&<Button type="button" variant="outline" disabled={send.isPending||read.isFetching} onClick={reload}>重新加载药品</Button>}<Button type="button" variant="outline" onClick={onClose}>关闭</Button></div>
  </form>}
 </DialogContent></Dialog>;
}
