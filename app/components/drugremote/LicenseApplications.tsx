import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { requestFormData, requestJson } from '../../lib/api';
import { createRequestId } from '../../lib/requestId';
import type { DrugIdentifier } from '../../services/drugCatalogFields';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

const companyTypes={BUSINESS_LICENSE:'营业执照',OPERATION_LICENSE:'经营许可证',GSP_CERT:'GSP 证书',GMP_CERT:'GMP 证书',AUTHORIZATION:'法人授权委托书',QUALITY_AGREEMENT:'质量保证协议'};
const drugTypes={REGISTRATION:'药品注册批件',IMPORT_REG:'进口注册证',INSPECTION:'检验报告',PACKAGE_INSERT:'说明书',BIO_BATCH:'批签发证明',SUPPLEMENT:'补充资料'};
type Application={id:string;drugId:string|null;licenseType:string;fileName:string;expiryDate:string;status:string;decisionReason:string|null;submissionKey:string};
type Draft={licenseType:string;licenseNo:string;issueDate:string;expiryDate:string};
const empty:Draft={licenseType:'',licenseNo:'',issueDate:'',expiryDate:''};
const statuses:Record<string,string>={PENDING:'待院方审核',APPROVED:'审核通过',REJECTED:'院方驳回'};
const labels:Record<string,string>={...companyTypes,...drugTypes};

export default function LicenseApplications({instance,ownerKey,drugId,canSubmit}:{
 instance:string;ownerKey:string;drugId?:DrugIdentifier;canSubmit:boolean;
}){
 const path=`/spd-instances/${encodeURIComponent(instance)}/license-applications`;
 const [scope,setScope]=useState<'company'|'drug'>(drugId==null?'company':'drug');
 const [draft,setDraft]=useState<Draft>(empty);
 const [file,setFile]=useState<File>();
 const [key,setKey]=useState('');
 const records=useQuery({queryKey:['license-applications',ownerKey,instance],queryFn:async({signal})=>
  (await requestJson<Application[]>(path,{signal})).data});
 const send=useMutation({mutationFn:async({requestKey,pdf}:{requestKey:string;pdf:File})=>{
  const body=new FormData();
  body.append('application',new Blob([JSON.stringify({...draft,drugId:scope==='drug'&&drugId!=null?String(drugId):null})],{type:'application/json'}));
  body.append('file',pdf);
  return (await requestFormData<Application>(path,{method:'POST',headers:{'Idempotency-Key':requestKey},body})).data;
 },onSuccess:()=>{setKey('');setDraft(empty);setFile(undefined);void records.refetch();}});
 const change=(field:keyof Draft,value:string)=>{setDraft(current=>({...current,[field]:value}));setKey('');send.reset();};
 const rows=records.data?.filter(row=>scope==='company'?row.drugId==null:row.drugId===String(drugId))??[];
 return <section className="space-y-4">
  {drugId!=null&&<label className="block text-sm">申报对象<select className="ml-2 rounded border p-2" disabled={send.isPending} value={scope} onChange={event=>{
   setScope(event.target.value as typeof scope);setDraft(empty);setFile(undefined);setKey('');send.reset();
  }}><option value="drug">当前药品</option><option value="company">本企业</option></select></label>}
  {canSubmit&&<form onSubmit={event=>{
   event.preventDefault();
   if(!file||send.isPending)return;
   const requestKey=key||createRequestId();setKey(requestKey);send.mutate({requestKey,pdf:file});
  }}>
   <fieldset disabled={send.isPending} className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm">证照类型<select required className="block w-full rounded border p-2" value={draft.licenseType} onChange={e=>change('licenseType',e.target.value)}>
     <option value="">请选择</option>{Object.entries(scope==='company'?companyTypes:drugTypes).map(([code,label])=><option key={code} value={code}>{label}</option>)}
    </select></label>
    <label className="text-sm">证照编号<Input required maxLength={128} value={draft.licenseNo} onChange={e=>change('licenseNo',e.target.value)}/></label>
    <label className="text-sm">签发日期<Input type="date" value={draft.issueDate} onChange={e=>change('issueDate',e.target.value)}/></label>
    <label className="text-sm">到期日期<Input required type="date" min={draft.issueDate||undefined} value={draft.expiryDate} onChange={e=>change('expiryDate',e.target.value)}/></label>
    <label className="text-sm sm:col-span-2">证照文件（PDF，最多 10 MiB）<Input type="file" accept=".pdf,application/pdf" required={!file} onChange={e=>{
     setFile(e.target.files?.[0]);setKey('');send.reset();
    }} /></label>
    <Button type="submit" className="w-fit">{send.isPending?'正在提交…':'提交证照申报'}</Button>
   </fieldset>
  </form>}
  {send.isError&&<p role="alert">{send.error.message}</p>}
  {send.isSuccess&&<p role="status">院方已收到申请：{send.data.submissionKey}</p>}
  <div className="flex items-center gap-3"><h3 className="font-medium">申报记录</h3><Button type="button" variant="outline" onClick={()=>void records.refetch()}>刷新记录</Button></div>
  {records.isPending&&<p role="status">正在读取申报记录…</p>}
  {records.isError&&<p role="alert">{records.error.message}</p>}
  {records.isSuccess&&!rows.length&&<p>暂无申报记录。</p>}
  <ul className="space-y-2 text-sm">{rows.map(row=><li className="rounded border p-2" key={row.id}>
   <p>{labels[row.licenseType]??row.licenseType} · {row.fileName} · {statuses[row.status]??row.status}</p>
   <p>到期 {row.expiryDate} · 申报号 {row.submissionKey}</p>
   {row.decisionReason&&<p>院方意见：{row.decisionReason}</p>}
  </li>)}</ul>
 </section>;
}
