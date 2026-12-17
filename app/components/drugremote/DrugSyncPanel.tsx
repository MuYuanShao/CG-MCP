import {useEffect,useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {getDrugSyncSettings,saveDrugSyncSettings,listDrugSyncJobs,scheduleDrug,changeDrugSyncTime,cancelDrugSync,resumeDrugSync} from '../../services/drugSync';
import type {SubmissionDraft} from '../../services/drugSubmissions';
import {createRequestId} from '../../lib/requestId';
import {useFeedback} from '../AppFeedback';
import {Button} from '../ui/button';
import {Input} from '../ui/input';
import {Table,TableHeader,TableHead,TableBody,TableRow,TableCell} from '../ui/table';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '../ui/dialog';

const labels:Record<string,string>={WAITING:'等待触发',RUNNING:'正在核实',UNCERTAIN:'结果待核实',SUBMITTED:'院方已受理，待审批结果',IMPORTED:'已纳入目录',REJECTED:'院方已驳回',TEMPORARY_PROFILE:'已形成临采档案',FAILED:'提交失败',BLOCKED:'自动处理已暂停',CANCELLED:'已取消触发'};
export default function DrugSyncPanel({instance,ownerKey,draft,canSubmit,embedded=false,active=true,canSchedule=true,mode='all'}:{
 instance:string;ownerKey:string;mode?:'all'|'settings'|'schedule';draft?:Omit<SubmissionDraft,'purchasePrice'>&{purchasePrice?:number};canSubmit:boolean;embedded?:boolean;active?:boolean;canSchedule?:boolean;
}){
 const {notify,confirm}=useFeedback();const client=useQueryClient();
 const storage=`drug-schedule:${JSON.stringify([ownerKey,instance])}`;
 const [pending,setPending]=useState<{key:string;draft:SubmissionDraft;runAt?:string}|null>(()=>{try{return JSON.parse(sessionStorage.getItem(storage)||'null');}catch{return null;}});
 const [runAt,setRunAt]=useState(''),[delay,setDelay]=useState(''),[poll,setPoll]=useState('');
 const [editId,setEditId]=useState(''),[editRunAt,setEditRunAt]=useState(''),[viewId,setViewId]=useState(''),[page,setPage]=useState(1);
 const settings=useQuery({queryKey:['drug-sync-settings',instance,ownerKey],queryFn:()=>getDrugSyncSettings(instance),enabled:active});
 const jobs=useQuery({queryKey:['drug-sync-jobs',instance,ownerKey],queryFn:()=>listDrugSyncJobs(instance),enabled:active&&mode!=='schedule',refetchInterval:active&&mode!=='schedule'?10000:false});
 const ready=jobs.isSuccess&&!jobs.isFetching;
 const lastPage=ready?Math.max(1,Math.ceil(jobs.data.length/20)):page;
 const pageOutOfRange=page>lastPage;
 useEffect(()=>{if(pageOutOfRange)setPage(lastPage);},[pageOutOfRange,lastPage]);
 const viewJob=ready?jobs.data.find(job=>job.id===viewId):undefined;
 const refresh=()=>client.invalidateQueries({queryKey:['drug-sync-jobs',instance,ownerKey]});
 const save=useMutation({mutationFn:()=>saveDrugSyncSettings(instance,{defaultDelaySeconds:Number(delay||settings.data?.defaultDelaySeconds||0),pollSeconds:Number(poll||settings.data?.pollSeconds||60)}),onSuccess:()=>{notify.success('触发时间与结果回查周期已保存');void client.invalidateQueries({queryKey:['drug-sync-settings',instance,ownerKey]});}});
 const create=useMutation({mutationFn:async()=>{
   if(!draft?.genericName?.trim()||!draft.manufacturer?.trim()||!draft.specification?.trim()||draft.purchasePrice==null)throw new Error('请先在资料申报中填写通用名、规格、生产企业和采购价');
   const value=pending??{key:createRequestId(),draft:{...draft,purchasePrice:draft.purchasePrice},...(runAt?{runAt:new Date(runAt).toISOString()}:{})};
   sessionStorage.setItem(storage,JSON.stringify(value));setPending(value);
   return scheduleDrug(instance,value.key,value.draft,value.runAt);
 },retry:false,onSuccess:()=>{notify.success('已安排触发，尚未代表院方受理或审批通过');sessionStorage.removeItem(storage);setPending(null);void refresh();}});
 const action=useMutation({mutationFn:async({id,cancel,resume}:{id:string;cancel:boolean;resume?:boolean})=>{
   if(resume)return resumeDrugSync(instance,id);
   if(cancel){if(!await confirm({title:'取消定时提交',description:'仅取消尚未触发的本次任务，不撤销院方已受理的申请。',confirmText:'取消任务'}))return;return cancelDrugSync(instance,id);}
   if(!editRunAt)throw new Error('请先选择新的触发时间');return changeDrugSyncTime(instance,id,new Date(editRunAt).toISOString());
 },onSuccess:result=>{if(result){notify.success('同步任务已更新');setEditId('');void refresh();}}});
 const content=<div className="space-y-4 text-sm">
   <p className="text-muted-foreground">后台按原请求号提交并核实结果，关闭页面仍可运行；审批完成前不会写成正式药品。仅展示最近100条任务，每页20条。</p>
   {settings.isError&&<p role="alert">{settings.error.message}</p>}
   {canSubmit&&<div className="space-y-3 rounded border p-4">
     <h3 className="font-medium">{mode==='schedule'?'安排定时提交':'触发设置'}</h3>
     {mode!=='schedule'&&<div className="flex flex-wrap items-end gap-3"><label>默认延迟（秒）<Input type="number" min="0" max="2678400" value={delay||settings.data?.defaultDelaySeconds||0} onChange={e=>setDelay(e.target.value)}/></label><label>结果回查周期（秒）<Input type="number" min="15" max="86400" value={poll||settings.data?.pollSeconds||60} onChange={e=>setPoll(e.target.value)}/></label><Button type="button" disabled={save.isPending||!settings.isSuccess} onClick={()=>save.mutate()}>保存同步设置</Button></div>}
     {mode!=='settings'&&<>
     <label className="block max-w-sm">指定触发时间（留空使用默认延迟）<Input type="datetime-local" value={runAt} onChange={e=>setRunAt(e.target.value)}/></label>
     <p className="text-muted-foreground">使用“资料申报”页签当前填写的资料：{draft?.genericName||'尚未填写药品资料'}。</p>
     {!canSchedule&&<p>当前申请正在处理或修正，请先完成该申请后再安排新的定时提交。</p>}
     <Button type="button" disabled={create.isPending||!settings.isSuccess||!canSchedule} onClick={()=>create.mutate()}>{pending?'按原请求核实定时任务':'按当前药品资料安排提交'}</Button>
     {pending&&<p role="status">保留原定时请求号：{pending.key}。响应不明时继续用原请求核实。</p>}
     </>}
   </div>}
   {(save.error||create.error||action.error)&&<p role="alert">{(save.error||create.error||action.error)?.message}</p>}
   {mode!=='schedule'&&<>
   <div className="flex flex-wrap items-center justify-between gap-3"><Button type="button" variant="outline" disabled={jobs.isFetching} onClick={()=>void refresh()}>刷新同步任务</Button>
     <nav aria-label="同步任务分页" className="flex items-center gap-2"><Button type="button" variant="outline" disabled={page===1||!ready} onClick={()=>setPage(page-1)}>上一页任务</Button><span>第 {page} 页 / 共 {lastPage} 页</span><Button type="button" variant="outline" disabled={page>=lastPage||!ready} onClick={()=>setPage(page+1)}>下一页任务</Button></nav>
   </div>
   {(jobs.isFetching||pageOutOfRange)&&<p role="status">正在加载任务…</p>}{jobs.isError&&<p role="alert">{jobs.error.message}</p>}
   {ready&&!pageOutOfRange&&<div className="rounded-md border [&>div]:max-h-[60vh] [&>div]:overflow-auto"><Table aria-label="定时同步任务">
     <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>{['请求号','任务状态','触发时间','原因','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
     <TableBody>{jobs.data.slice((page-1)*20,page*20).map(job=><TableRow key={job.id}>
       <TableCell className="min-w-48 max-w-sm whitespace-normal"><span className="break-all font-mono text-xs">{job.requestKey}</span></TableCell><TableCell>{labels[job.state]??job.state}</TableCell><TableCell>{job.dueAt}</TableCell><TableCell className="max-w-xs whitespace-normal">{job.errorCode||'—'}</TableCell>
       <TableCell><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>setViewId(job.id)}>查看任务</Button>
         {canSubmit&&job.state==='WAITING'&&<><Button type="button" variant="outline" disabled={action.isPending} onClick={()=>{setEditRunAt('');setEditId(job.id);}}>调整触发时间</Button><Button type="button" variant="outline" disabled={action.isPending} onClick={()=>action.mutate({id:job.id,cancel:true})}>取消触发</Button></>}
         {canSubmit&&job.state==='BLOCKED'&&<Button type="button" variant="outline" disabled={action.isPending} onClick={()=>action.mutate({id:job.id,cancel:false,resume:true})}>核对后恢复原任务</Button>}
       </div></TableCell>
     </TableRow>)}{jobs.data.length===0&&<TableRow><TableCell colSpan={5} className="py-8 text-center text-muted-foreground">暂无同步任务。</TableCell></TableRow>}</TableBody>
   </Table></div>}
   <Dialog open={!!editId} onOpenChange={open=>{if(!open)setEditId('');}}><DialogContent><DialogHeader><DialogTitle>调整触发时间</DialogTitle><DialogDescription>仅修改尚未触发任务的时间，不会创建另一份申请。</DialogDescription></DialogHeader>
     <label>新的触发时间<Input type="datetime-local" value={editRunAt} onChange={e=>setEditRunAt(e.target.value)}/></label>
     {action.isError&&<p role="alert">{action.error.message}</p>}
     <Button type="button" disabled={!canSubmit||action.isPending||!editRunAt} onClick={()=>action.mutate({id:editId,cancel:false})}>保存触发时间</Button>
   </DialogContent></Dialog>
   <Dialog open={!!viewId} onOpenChange={open=>{if(!open)setViewId('');}}><DialogContent><DialogHeader><DialogTitle>同步任务详情</DialogTitle><DialogDescription>当前任务及回查结果以服务器状态为准。</DialogDescription></DialogHeader>
     {viewJob?<dl className="grid grid-cols-[100px_1fr] gap-3">{[['请求号',viewJob.requestKey],['任务状态',labels[viewJob.state]??viewJob.state],['触发时间',viewJob.dueAt],['创建时间',viewJob.createdAt],['原因',viewJob.errorCode||'—']].map(([label,value])=><div className="contents" key={label}><dt>{label}</dt><dd className="break-all">{value}</dd></div>)}</dl>:<p>{jobs.isFetching?'正在核实任务…':jobs.error?.message||'当前任务不在本次查询范围，请刷新任务列表。'}</p>}
   </DialogContent></Dialog>
   </>}
 </div>;
 return embedded?<section aria-label="定时同步与审批结果回查">{content}</section>:<details className="rounded border p-3"><summary>{mode==='schedule'?'安排定时提交':'定时同步与审批结果回查'}</summary><div className="mt-3">{content}</div></details>;
}
