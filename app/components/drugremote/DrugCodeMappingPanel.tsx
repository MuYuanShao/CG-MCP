import type {DrugIdentifier} from '../../services/drugCatalogFields';
import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {getDrugCodeMappings,getDrugCodeMappingHistory,type DrugCodeMapping} from '../../services/drugRemote';
import {ApiError} from '../../lib/api';
import {Button} from '../ui/button';

const fields:[keyof DrugCodeMapping,string][]=[['id','映射ID'],['drugId','品规ID'],['traceCode','追溯编码'],['gtin','GTIN'],['nationalDrugCode','国家药品编码'],['nmpaDrugId','NMPA药品标识'],['insuranceCode','医保编码'],['nonInsurance','非医保标记'],['status','状态'],['version','版本'],['changeReason','变更原因'],['replacedBy','替代映射ID'],['conflictStatus','冲突状态'],['lastVerifiedAt','最后核验'],['createdAt','建立时间'],['updatedAt','更新时间']];
const show=(v:unknown)=>v==null?'未维护':typeof v==='boolean'?(v?'是':'否'):String(v);
const insurance=(v:unknown)=>v==null?'未维护':show(v===true||v===1);
const denied=(e:Error|null)=>e instanceof ApiError&&[401,403,404].includes(e.status);
export default function DrugCodeMappingPanel({instance,id,ownerKey}:{instance:string;id:DrugIdentifier;ownerKey:string}){
 const [historyOpen,setHistoryOpen]=useState(false),[page,setPage]=useState(0);
 const current=useQuery({queryKey:['unified-drug-codes',ownerKey,instance,id],queryFn:({signal})=>getDrugCodeMappings(instance,id,signal),staleTime:0,retry:false});
 const history=useQuery({queryKey:['drug-code-history',ownerKey,instance,id,page],queryFn:({signal})=>getDrugCodeMappingHistory(instance,id,page,signal),enabled:historyOpen,staleTime:0,retry:false});
 const inaccessible=denied(current.error)||(historyOpen&&denied(history.error));
 return <section aria-label="药品编码映射" className="space-y-3"><h3 className="font-medium">药品编码映射</h3>
  <Button type="button" variant="outline" disabled={current.isFetching||(historyOpen&&history.isFetching)} onClick={()=>{void current.refetch();if(historyOpen)void history.refetch();}}>刷新编码及历史</Button>
  {inaccessible&&<p role="alert">当前品规或编码历史无权访问，请确认院方授权。</p>}
  {!inaccessible&&<>{current.isFetching&&<p>正在读取编码映射…</p>}{current.isError&&<p role="alert">编码映射读取失败：{current.error.message}</p>}
   {current.isSuccess&&!current.isFetching&&<div className="max-h-64 overflow-auto"><table className="w-full text-sm"><thead><tr>{fields.map(([key,label])=><th className="p-2 text-left whitespace-nowrap" key={key}>{label}</th>)}</tr></thead><tbody>{current.data.map(m=><tr key={m.id}>{fields.map(([key])=><td className="p-2 break-all" key={key}>{key==='nonInsurance'?insurance(m[key]):show(m[key])}</td>)}</tr>)}</tbody></table>{!current.data.length&&<p>暂无已维护的编码映射，不能用院内编码猜测官方编码。</p>}</div>}
  </>}
  <Button type="button" variant="outline" onClick={()=>setHistoryOpen(v=>!v)}>{historyOpen?'收起编码历史':'查看编码历史'}</Button>
  {historyOpen&&!inaccessible&&<section aria-label="编码映射历史" className="space-y-2">
   {history.isFetching&&<p>正在读取编码历史…</p>}{history.isError&&<p role="alert">编码历史读取失败：{history.error.message}</p>}
   {history.isSuccess&&!history.isFetching&&<><p>历史共 {history.data.totalElements} 条，第 {page+1} 页</p><div className="max-h-64 overflow-auto"><table className="w-full text-sm"><thead><tr>{['历史ID','映射ID','版本','状态','追溯编码','GTIN','国家药品编码','NMPA药品标识','医保编码','非医保标记','冲突状态','替代映射ID','变更原因','操作人','记录时间','品规ID'].map(t=><th key={t} className="p-2 whitespace-nowrap text-left">{t}</th>)}</tr></thead><tbody>{history.data.content.map(m=><tr key={m.id}>{[m.id,m.mappingId,m.version,m.status,m.traceCode,m.gtin,m.nationalDrugCode,m.nmpaDrugId,m.insuranceCode,insurance(m.nonInsurance),m.conflictStatus,m.replacedBy,m.changeReason,m.operatorId,m.createdAt,m.drugId].map((v,i)=><td key={i} className="p-2 break-all">{show(v)}</td>)}</tr>)}</tbody></table>{!history.data.content.length&&<p>暂无编码版本历史。</p>}</div></>}
   <div className="flex gap-2"><Button type="button" variant="outline" disabled={page===0||history.isFetching} onClick={()=>setPage(v=>v-1)}>上一页编码历史</Button><Button type="button" variant="outline" disabled={!history.isSuccess||history.isFetching||(page+1)*20>=history.data.totalElements} onClick={()=>setPage(v=>v+1)}>下一页编码历史</Button></div>
  </section>}
 </section>;
}
