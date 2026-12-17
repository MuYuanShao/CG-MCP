import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { hunanStatus, startHunanSync, saveHunanSync, hunanDeliveries, resumeHunanDelivery } from '../../services/drugSource';
import { getDrugCapabilities, listDrugInstances } from '../../services/drugRemote';
import DrugSyncPanel from './DrugSyncPanel';
import { recordFrontendOperation } from '../../services/operationLogs';
import { useFeedback } from '../AppFeedback';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

function HunanSyncSettings({ ownerKey }: { ownerKey: string }) {
 const [interval,setInterval]=useState('');
 const {notify}=useFeedback();
 const status=useQuery({queryKey:['unified-drug-source-status',ownerKey],queryFn:hunanStatus,refetchInterval:10000});
 const deliveries=useQuery({queryKey:['hunan-change-deliveries',ownerKey],queryFn:hunanDeliveries,refetchInterval:10000});
 const seconds=Number(interval||status.data?.intervalSeconds||86400);
 const validInterval=Number.isInteger(seconds)&&seconds>=3600&&seconds<=2592000;
 const log=(actionCode:string,message:string)=>void recordFrontendOperation({moduleCode:'HUNAN_SYNC',actionCode,message});
 const sync=useMutation({mutationFn:startHunanSync,onSuccess:()=>{
  notify.success('已安排招采目录同步');void status.refetch();log('SYNC','安排招采目录同步');
 }});
 const save=useMutation({mutationFn:(enabled:boolean)=>saveHunanSync(enabled,seconds),onSuccess:(_,enabled)=>{
  notify.success('招采目录同步设置已保存');void status.refetch();log('SETTINGS',enabled?`启用自动同步，周期 ${seconds} 秒`:'暂停自动同步');
 }});
 const resume=useMutation({mutationFn:({runId,instanceId}:{runId:string;instanceId:string})=>resumeHunanDelivery(runId,instanceId),
  onSuccess:(_,item)=>{notify.success('已安排从原断点恢复投递');void deliveries.refetch();log('RESUME',`恢复招采变更投递（${item.instanceId}）`);}
 });
 return <section className="space-y-5" aria-label="招采目录同步">
  <div className="space-y-3 rounded-lg border border-border bg-background p-5">
   <h2 className="font-medium">招采目录同步</h2>
   {status.isPending&&<p role="status">正在读取同步状态…</p>}
   {status.isError&&<p role="alert">同步状态读取失败：{status.error.message}</p>}
   {status.data&&<>
    <p className="text-sm">{status.data.enabled?'自动同步已启用':'自动同步已暂停'} · 本轮读取 {status.data.readRows??0} / {status.data.totalRows??0} 条</p>
    {status.data.publishedAt&&<p className="text-sm">最近发布：{status.data.publishedAt.replace('T',' ')} · {status.data.publishedRows??0} 条</p>}
    {status.data.nextRunAt&&status.data.enabled&&<p className="text-sm">下次同步：{status.data.nextRunAt.replace('T',' ')}</p>}
    {status.data.lastError&&<p role="alert">{status.data.lastError}</p>}
    <label className="block max-w-xs space-y-1 text-sm">同步周期（秒）<Input type="number" min="3600" max="2592000" value={interval||status.data.intervalSeconds} onChange={event=>setInterval(event.target.value)} /></label>
    <p className="text-sm text-muted-foreground">支持 1 小时至 30 天。</p>
    <div className="flex flex-wrap gap-2">
     <Button disabled={!validInterval||save.isPending} onClick={()=>save.mutate(true)}>启用并保存周期</Button>
     <Button variant="outline" disabled={!validInterval||save.isPending} onClick={()=>save.mutate(false)}>暂停自动同步</Button>
     <Button variant="outline" disabled={sync.isPending} onClick={()=>sync.mutate()}>立即同步</Button>
    </div>
   </>}
   {sync.isError&&<p role="alert">{sync.error.message}</p>}
   {save.isError&&<p role="alert">{save.error.message}</p>}
  </div>
  <div className="space-y-3 rounded-lg border border-border bg-background p-5">
   <h2 className="font-medium">院方变更投递</h2>
   {deliveries.isPending&&<p role="status">正在读取投递记录…</p>}
   {deliveries.isError&&<p role="alert">{deliveries.error.message}</p>}
   {resume.isError&&<p role="alert">{resume.error.message}</p>}
   {deliveries.isSuccess&&!deliveries.data.length&&<p className="text-sm text-muted-foreground">暂无投递记录。</p>}
   {deliveries.data?.map(d=><div className="flex flex-wrap items-center gap-2 text-sm" key={JSON.stringify([d.runId,d.instanceId])}>
    <span>{d.name??d.instanceId}：{d.complete?'已投递完成':d.paused?'投递已暂停：'+(d.lastError??'待核对'):d.waitingForPrevious?'等待上一版本投递完成':d.lastError?'投递失败，将重试：'+d.lastError:'等待投递'}</span>
    {!!d.paused&&!d.complete&&!d.waitingForPrevious&&<Button variant="outline" disabled={resume.isPending} onClick={()=>resume.mutate(d)}>恢复投递</Button>}
   </div>)}
  </div>
 </section>;
}

export default function DrugSyncSettingsPage({ownerKey,canManage,canSubmit}:{
 ownerKey:string;canManage:boolean;canSubmit:boolean;
}){
 const [instance,setInstance]=useState('');
 const instances=useQuery({queryKey:['unified-drug-targets',ownerKey],queryFn:({signal})=>listDrugInstances(signal)});
 useEffect(()=>{if(instances.data?.length===1&&!instance)setInstance(instances.data[0]!.id);},[instances.data,instance]);
 const selected=instances.data?.some(item=>item.id===instance);
 const capabilities=useQuery({queryKey:['unified-drug-submit',ownerKey,instance],
  queryFn:({signal})=>getDrugCapabilities(instance,signal),enabled:!!selected,retry:false});
 return <section className="space-y-5 p-6">
  <h1 className="text-2xl font-semibold">药品同步管理</h1>
  {canManage&&<HunanSyncSettings ownerKey={ownerKey}/>}
  <section className="space-y-3 rounded-lg border border-border bg-background p-5">
   <h2 className="font-medium">药品定时申报与回查</h2>
   <label className="text-sm">接收医院<select className="ml-3 rounded border p-2" value={instance} onChange={e=>setInstance(e.target.value)}>
    <option value="">请选择医院</option>
    {instances.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
   </select></label>
   {instances.isPending&&<p role="status">正在加载医院…</p>}
   {instances.isSuccess&&!instances.data.length&&<p className="text-sm text-muted-foreground">当前账号暂无可用的接收医院。</p>}
   {instances.isError&&<p role="alert">{instances.error.message}</p>}
   {capabilities.isError&&<p role="alert">{capabilities.error.message}</p>}
   {selected&&<DrugSyncPanel key={instance} instance={instance} ownerKey={ownerKey} mode="settings" embedded
     canSubmit={canSubmit&&capabilities.isSuccess&&!capabilities.isFetching&&capabilities.data.submit}/>}
  </section>
 </section>;
}
