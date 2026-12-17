import {useEffect,useState,useRef} from 'react';
import {useQuery,useMutation} from '@tanstack/react-query';
import {Search,Plus,RefreshCw,Download} from 'lucide-react';
import {listUnifiedDrugs,emptyCatalogFilters,exportSelectedDrugs,selectDrug,type DrugSelection,type DrugCatalogFilters,type UnifiedDrugRow} from '../services/unifiedDrugCatalog';
import {listDrugInstances,getDrugCapabilities,getDrug} from '../services/drugRemote';
import {hunanStatus} from '../services/drugSource';
import SupplierDrugConfirmation from './drugremote/SupplierDrugConfirmation';
import DrugCodeMappingPanel from './drugremote/DrugCodeMappingPanel';
import DrugAdmissionPanel from './drugremote/DrugAdmissionPanel';
import {drugFieldLabels} from '../services/drugCatalogFields';
import {useFeedback} from './AppFeedback';import DrugSubmissions from './drugremote/DrugSubmissions';
import {Button} from './ui/button';import {Input} from './ui/input';
import {Checkbox} from './ui/checkbox';import DrugEditDialog from './drugremote/DrugEditDialog';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from './ui/dialog';
const label:Record<string,string>={platformItemId:'交易编码',minPackageQty:'包装数量',insuranceCode:'医保编码',listingPrice:'官网价格',catalogCategory:'目录属性',insuranceMark:'医保标识'};
function value(v:unknown){return v==null||v===''?'—':typeof v==='boolean'?v?'是':'否':typeof v==='object'?JSON.stringify(v):String(v);}
const insuranceLabel=(v:unknown)=>v==='INSURANCE'?'医保':v==='NON_INSURANCE'?'非医保':'待确认';
function catalogState(row:UnifiedDrugRow){
 if(row.source==='HUNAN')return <span className="rounded bg-muted px-2 py-1 text-muted-foreground">来源参考</span>;
 if(row.values.enabled===false||row.values.enabled===0)return <span className="rounded bg-muted px-2 py-1 text-muted-foreground">停用</span>;
 if(row.values.catalogReadOnly===true)return <span className="rounded bg-muted px-2 py-1 text-muted-foreground">院内启用 · 管理查看</span>;
 if(row.values.supplierConfirmation==='DETAILS_PENDING'||row.values.supplierConfirmation==='SUPPLY_PENDING')
  return <span className="rounded bg-amber-50 px-2 py-1 text-amber-800">{row.values.supplierConfirmation==='DETAILS_PENDING'?'待确认资料':'待确认供货'}</span>;
 const blocks=row.values.supplyContractBlocks;
 if(Array.isArray(blocks)&&blocks.length)return <span className="rounded bg-amber-50 px-2 py-1 text-amber-800" title={blocks.join('、')}>新采购受限</span>;
 return <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-700">启用</span>;
}
function UnifiedDrugCatalogWorkspace({permissions,ownerKey}:{permissions:string[];ownerKey:string}){
 const {notify}=useFeedback();const [search,setSearch]=useState(''),[keyword,setKeyword]=useState(''),[origin,setOrigin]=useState('ALL'),[page,setPage]=useState(0);
 const [draftFilters,setDraftFilters]=useState<DrugCatalogFilters>({...emptyCatalogFilters}),[filters,setFilters]=useState<DrugCatalogFilters>({...emptyCatalogFilters}),[more,setMore]=useState(false),[draftOrigin,setDraftOrigin]=useState('ALL');
 const [hospitalId,setHospitalId]=useState(''),[draftHospitalId,setDraftHospitalId]=useState('');
 const [selected,setSelected]=useState<UnifiedDrugRow|null>(null),[create,setCreate]=useState(false),[target,setTarget]=useState('');
 const [checked,setChecked]=useState<Record<string,DrugSelection>>({}),[editing,setEditing]=useState<UnifiedDrugRow|null>(null);
 const activeExport=useRef<AbortController|null>(null);
 useEffect(()=>()=>activeExport.current?.abort(),[]);
 const allowed=permissions.includes('drugs:read');
 const canSubmit=permissions.includes('drugs:submit');
 const status=useQuery({queryKey:['unified-drug-source-status',ownerKey],queryFn:hunanStatus,enabled:allowed,refetchInterval:10000});
 const query=useQuery({queryKey:['unified-drug-catalog',ownerKey,page,keyword,origin,filters,hospitalId,status.data?.publishedRunId],queryFn:({signal})=>listUnifiedDrugs(page,keyword,origin,signal,filters,...(hospitalId?[hospitalId]:[])),enabled:allowed,staleTime:0});
 const instances=useQuery({queryKey:['unified-drug-targets',ownerKey],queryFn:({signal})=>listDrugInstances(signal),enabled:allowed&&create});
 useEffect(()=>{if(instances.data?.length===1&&!target)setTarget(instances.data[0]!.id);},[instances.data,target]);
 const recipient=instances.isSuccess?instances.data.find(hospital=>hospital.id===target):undefined;
 const capability=useQuery({queryKey:['unified-drug-submit',ownerKey,target],queryFn:({signal})=>getDrugCapabilities(target,signal),enabled:create&&!!recipient,staleTime:0,retry:false,refetchInterval:60000});
 const detail=useQuery({queryKey:['unified-drug-detail',ownerKey,selected?.instanceId,selected?.drugId],queryFn:({signal})=>getDrug(selected!.instanceId!,selected!.drugId!,signal),enabled:allowed&&selected?.source==='HOSPITAL'&&!!selected.instanceId&&!!selected.drugId,staleTime:0});
 const rows=query.isSuccess&&!query.isFetching?query.data.records:[];const total=query.data?.total??0,last=Math.max(0,Math.ceil(total/20)-1);
 useEffect(()=>setChecked({}),[keyword,origin,filters,hospitalId,status.data?.publishedRunId]);
 useEffect(()=>{if(query.isError)setChecked({});},[query.isError]);
 const selection=Object.values(checked),allChecked=rows.length>0&&rows.every(row=>!!checked[row.key]),someChecked=rows.some(row=>!!checked[row.key]);
 const exporting=useMutation({mutationFn:async(values:DrugSelection[])=>{
  const controller=new AbortController();activeExport.current=controller;
  try{const file=await exportSelectedDrugs(values,AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]));controller.signal.throwIfAborted();const url=URL.createObjectURL(file.blob);const link=document.createElement('a');link.href=url;link.download=file.fileName;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);return values.length;}finally{activeExport.current=null;}
 },onSuccess:count=>{notify.success(`已导出${count}条勾选药品`);setChecked({});},onError:()=>setChecked({})});
 function toggle(row:UnifiedDrugRow,selected:boolean){if(selected&&selection.length>=200&&!checked[row.key]){notify.error('每次最多选择200条药品');return;}setChecked(previous=>{const next={...previous};if(selected)next[row.key]=selectDrug(row);else delete next[row.key];return next;});}
 useEffect(()=>{if(query.isSuccess&&page>last)setPage(last);},[query.isSuccess,page,last]);
 const record=selected?.source==='HUNAN'?selected.values:detail.isSuccess&&!detail.isFetching?detail.data:undefined;
 if(!allowed)return <div className="p-6">当前账号没有药品目录访问权限。</div>;
 return <section className="space-y-4" aria-label="统一药品目录">
  <div className="rounded-lg border border-border bg-background p-5"><form onSubmit={e=>{e.preventDefault();const next=Object.fromEntries(Object.entries(draftFilters).map(([key,value])=>[key,value.trim()])) as DrugCatalogFilters;setKeyword(search.trim());setFilters(next);const nextHospital=draftOrigin==='HOSPITAL'?draftHospitalId:'';setOrigin(draftOrigin);setHospitalId(nextHospital);setPage(0);if(nextHospital===hospitalId&&search.trim()===keyword&&page===0&&draftOrigin===origin&&JSON.stringify(next)===JSON.stringify(filters))void query.refetch();}}>
   <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><label className="space-y-2 text-sm"><span>药品名称或编码</span><Input aria-label="药品名称或编码" placeholder="通用名、商品名或药品编码" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}/></label>
    {(['manufacturer','approvalNo','insuranceCode'] as const).map(key=><label className="space-y-2 text-sm" key={key}><span>{({manufacturer:'生产厂家',approvalNo:'批准文号',insuranceCode:'医保编码'})[key]}</span><Input aria-label={({manufacturer:'生产厂家',approvalNo:'批准文号',insuranceCode:'医保编码'})[key]} placeholder="支持部分内容匹配" maxLength={100} value={draftFilters[key]} onChange={e=>setDraftFilters(v=>({...v,[key]:e.target.value}))}/></label>)}
   </div>
   {more&&<div id="drug-more-filters" className="mb-4 grid gap-4 border-t border-border pt-4 sm:grid-cols-2 xl:grid-cols-4">
    {(['dosageForm','specification'] as const).map(key=><label className="space-y-2 text-sm" key={key}><span>{key==='dosageForm'?'剂型':'规格'}</span><Input aria-label={key==='dosageForm'?'剂型':'规格'} placeholder="支持部分内容匹配" maxLength={key==='dosageForm'?64:100} value={draftFilters[key]} onChange={e=>setDraftFilters(v=>({...v,[key]:e.target.value}))}/></label>)}
    <label className="space-y-2 text-sm"><span>数据来源</span><select aria-label="数据来源" className="w-full rounded-lg border border-border bg-input-background px-3 py-2" value={draftOrigin} onChange={e=>{setDraftOrigin(e.target.value);if(e.target.value!=='HOSPITAL')setDraftHospitalId('');}}><option value="ALL">全部来源</option><option value="HUNAN">湖南招采</option><option value="HOSPITAL">医院维护</option></select></label>
    <label className="space-y-2 text-sm"><span>目录状态</span><select aria-label="目录状态" className="w-full rounded-lg border border-border bg-input-background px-3 py-2" value={draftFilters.state} onChange={e=>setDraftFilters(v=>({...v,state:e.target.value}))}><option value="ALL">全部状态</option><option value="ENABLED">启用（医院维护）</option><option value="DISABLED">停用（医院维护）</option><option value="REFERENCE">来源参考（湖南招采）</option></select></label>
   </div>}
   {draftOrigin==='HOSPITAL'&&<label className="mb-4 block max-w-sm space-y-2 text-sm"><span>目标医院</span>
    <select className="w-full rounded-lg border border-border bg-input-background px-3 py-2" value={draftHospitalId} onChange={event=>setDraftHospitalId(event.target.value)}>
     <option value="">全部授权医院</option>
     {query.data?.hospitals?.map(hospital=><option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
    </select></label>}
   <div className="flex flex-wrap gap-3"><Button type="submit"><Search className="size-4"/>查询</Button><Button type="button" variant="outline" onClick={()=>{setSearch('');setKeyword('');setOrigin('ALL');setDraftOrigin('ALL');setHospitalId('');setDraftHospitalId('');setDraftFilters({...emptyCatalogFilters});setFilters({...emptyCatalogFilters});setPage(0);}}>重置</Button><Button type="button" variant="ghost" aria-expanded={more} aria-controls="drug-more-filters" onClick={()=>setMore(v=>!v)}>{more?'收起筛选':'更多筛选'}{Object.values(filters).filter(v=>v&&v!=='ALL').length?`（已应用${Object.values(filters).filter(v=>v&&v!=='ALL').length}项）`:''}</Button></div>
  </form></div>
  {status.isPending&&<p role="status" className="text-sm">正在核实招采来源版本…</p>}{status.isError&&<p role="alert" className="text-sm text-destructive">招采同步状态读取失败：{status.error.message}</p>}
  {status.data&&<div className="rounded border p-3 text-sm" aria-label="招采来源状态"><p>{status.data.publishedRunId?`湖南公开参考目录：已发布${status.data.publishedRows??'—'}条；发布时间：${status.data.publishedAt?.replace('T',' ')??'待核实'}`:'湖南来源尚无完整发布版本；当前可见目录不代表官网全量数据已获取。'}</p>{status.data.lastError&&<p role="alert">同步暂停：{status.data.lastError}。当前仍使用上次完整版本。</p>}<p className="text-muted-foreground">湖南招采数据为公开参考，不代表医院准入或医保认定；医院正式目录按当前账号权限读取。</p></div>}
  <div className="flex flex-wrap gap-3 rounded-lg border border-border bg-background p-4">
   <Button variant={canSubmit?'default':'outline'} onClick={()=>setCreate(true)}>
    {canSubmit&&<Plus className="size-4" aria-hidden="true"/>}{canSubmit?'新增药品':'查看申报记录'}
   </Button>
   <Button variant="outline" disabled={!selection.length||!permissions.includes('drugs:export')||exporting.isPending} onClick={()=>exporting.mutate(selection)}><Download className="size-4"/>{exporting.isPending?'正在导出…':`批量导出（${selection.length}）`}</Button>
   <Button variant="outline" disabled={query.isFetching} onClick={()=>{setChecked({});void query.refetch();}}><RefreshCw className="size-4"/>刷新目录</Button>
   {!!selection.length&&<Button variant="ghost" disabled={exporting.isPending} onClick={()=>setChecked({})}>清空选择</Button>}
  </div>
  <div className="overflow-hidden rounded-lg border border-border bg-background">
   {query.data?.hospitalScope==='ADMIN'&&<p className="p-4 text-sm text-muted-foreground">管理员目录：显示已授权接入医院的全部正式药品。管理查看不代表可采购或可代表供应商修改；合同附件和业务操作仍独立授权。</p>}{query.isFetching&&<p role="status" className="p-5">正在汇总湖南招采及医院药品…</p>}{query.isError&&<p role="alert" className="p-5 text-destructive">{query.error.message}，请刷新重试。</p>}
   {exporting.isError&&<p role="alert" className="p-4 text-destructive">{exporting.error.message}</p>}
   <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm"><thead className="bg-muted/40 text-muted-foreground"><tr><th className="px-4 py-3"><Checkbox aria-label="选择本页药品" checked={allChecked?true:someChecked?'indeterminate':false} disabled={!rows.length||exporting.isPending} onCheckedChange={value=>{const next={...checked};if(value===true){const additions=rows.filter(row=>!next[row.key]);if(selection.length+additions.length>200){notify.error('每次最多选择200条药品');return;}for(const row of rows)next[row.key]=selectDrug(row);}else for(const row of rows)delete next[row.key];setChecked(next);}}/></th>{['药品编码','药品名称','通用名','剂型','规格','生产厂家','批准文号','医保标识','来源',...(origin==='HOSPITAL'?['目标医院']:[]),'状态','操作'].map(c=><th className="px-4 py-3 font-medium" key={c}>{c}</th>)}</tr></thead><tbody className="divide-y divide-border">{rows.map(row=><tr className="hover:bg-accent/50" key={row.key}><td className="px-4 py-3"><Checkbox aria-label={`选择药品 ${String(row.values.hospitalDrugCode??row.values.platformItemId)}`} checked={!!checked[row.key]} disabled={exporting.isPending} onCheckedChange={value=>toggle(row,value===true)}/></td>{[row.values.hospitalDrugCode??row.values.platformItemId,row.values.tradeName??row.values.genericName,row.values.genericName,row.values.dosageForm,row.values.specification,row.values.manufacturer,row.values.approvalNo,insuranceLabel(row.values.insuranceMark),row.source==='HUNAN'?'湖南招采':'医院维护'].map((v,i)=><td className="px-4 py-3" key={i}>{value(v)}</td>)}{origin==='HOSPITAL'&&<td className="px-4 py-3">{row.hospitalName??row.instanceId??'—'}</td>}<td className="px-4 py-3">{catalogState(row)}</td><td className="space-x-2 px-4 py-3"><Button variant="outline" disabled={row.source==='HUNAN'||row.values.catalogReadOnly===true||!permissions.includes('drugs:submit')} title={row.source==='HUNAN'?'湖南招采官网原始数据由同步维护，不允许直接编辑':row.values.catalogReadOnly===true?'管理员全量目录仅供查看，不代表其他供应商提交修改申请':'修改后提交SPD-Z药品编辑审批'} onClick={()=>setEditing(row)}>编辑</Button>{row.source==='HOSPITAL'&&row.values.catalogReadOnly!==true&&row.instanceId&&row.drugId&&permissions.includes('drugs:submit')&&
    (row.values.supplierConfirmation==='DETAILS_PENDING'||row.values.supplierConfirmation==='SUPPLY_PENDING')&&
    <SupplierDrugConfirmation key={String(row.values.supplierConfirmation)} instance={row.instanceId} id={row.drugId} ownerKey={ownerKey}
     status={row.values.supplierConfirmation} onConfirmed={()=>void query.refetch()}/>}
    <Button variant="outline" onClick={()=>setSelected(row)}>详情</Button></td></tr>)}</tbody></table></div>
   {query.isSuccess&&!query.isFetching&&rows.length===0&&<p className="p-8 text-center text-muted-foreground">暂无符合条件的药品。</p>}
   <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4 text-sm"><span>每页20条 · 共{total}条</span><div className="flex items-center gap-2"><Button variant="outline" disabled={page===0||query.isFetching} onClick={()=>setPage(0)}>首页</Button><Button variant="outline" disabled={page===0||query.isFetching} onClick={()=>setPage(v=>v-1)}>上一页</Button><span>第{page+1}页 / 共{last+1}页</span><Button variant="outline" disabled={page>=last||query.isFetching} onClick={()=>setPage(v=>v+1)}>下一页</Button><Button variant="outline" disabled={page>=last||query.isFetching} onClick={()=>setPage(last)}>末页</Button></div></div>
  </div>
  {editing?.instanceId&&editing.drugId&&<DrugEditDialog key={`${ownerKey}:${editing.key}`} instance={editing.instanceId} id={editing.drugId} ownerKey={ownerKey} onClose={()=>setEditing(null)} onSubmitted={()=>void query.refetch()}/>}
  <Dialog open={!!selected} onOpenChange={open=>{if(!open)setSelected(null);}}><DialogContent className="max-h-[85vh] sm:max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>药品详情</DialogTitle><DialogDescription>统一目录中的完整来源资料；医院维护记录按原权限实时回查。</DialogDescription></DialogHeader>
   {selected?.source==='HOSPITAL'&&selected.hospitalName&&<p className="text-sm">所属医院：{selected.hospitalName}</p>}
   {selected?.source==='HOSPITAL'&&detail.isFetching&&<p>正在加载完整字段…</p>}{detail.isError&&selected?.source==='HOSPITAL'&&<p role="alert">{detail.error.message}</p>}
   {record?.insuranceMark==='UNKNOWN'&&<p role="status" className="text-sm text-amber-700">医保标识待确认：请核对院方医保类别与有效医保编码；缺码或类别与编码冲突不直接认定非医保。</p>}
   {record&&<dl className="grid grid-cols-[160px_1fr] gap-3 text-sm">{Object.entries(record).filter(([key])=>key!=='catalogReadOnly').map(([key,v])=><div className="contents" key={key}><dt className="text-muted-foreground">{label[key]??drugFieldLabels[key]??key}</dt><dd className="break-all">{key==='insuranceMark'?insuranceLabel(v):value(v)}</dd></div>)}</dl>}
   {selected?.source==='HOSPITAL'&&record&&selected.instanceId&&selected.drugId&&<DrugCodeMappingPanel key={`${ownerKey}:${selected.instanceId}:${selected.drugId}`} instance={selected.instanceId} id={selected.drugId} ownerKey={ownerKey}/>}
   {selected?.source==='HOSPITAL'&&record&&record.catalogReadOnly!==true&&selected.instanceId&&selected.drugId&&<DrugAdmissionPanel key={`admission:${ownerKey}:${selected.instanceId}:${selected.drugId}`} instance={selected.instanceId} id={selected.drugId} ownerKey={ownerKey}/>}

  </DialogContent></Dialog>
  <Dialog open={create} onOpenChange={setCreate}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-[min(72rem,calc(100%-2rem))]"><DialogHeader>
   <DialogTitle>{canSubmit?'新增药品':'申报记录'}</DialogTitle>
   <DialogDescription>{canSubmit?'选择接收医院，填写新药引进资料或查看本人提交记录。':'选择接收医院查看本人申请和审批结果。'}</DialogDescription>
  </DialogHeader>
   {instances.isPending&&<p role="status">正在加载审批接收单位…</p>}
   {instances.isError&&<div className="space-y-2"><p role="alert">{instances.error.message}</p><Button variant="outline" onClick={()=>void instances.refetch()}>重试加载医院</Button></div>}
   {instances.isSuccess&&instances.data.length===0&&<p role="status">当前账号没有已授权的接收医院。</p>}
   <label className="text-sm">{canSubmit?'提交审批至':'接收医院'}<select disabled={!instances.isSuccess} className="ml-3 rounded border p-2" value={recipient?.id??''} onChange={e=>setTarget(e.target.value)}><option value="">请选择接收单位</option>{instances.data?.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
   {recipient&&capability.isPending&&<p role="status">正在核验医院访问权限…</p>}
   {recipient&&capability.isError&&<div className="space-y-2"><p role="alert">{capability.error.message}</p><Button variant="outline" disabled={capability.isFetching} onClick={()=>void capability.refetch()}>重试核验医院权限</Button></div>}
   {recipient&&capability.isSuccess&&!capability.data.read&&<p role="alert">当前账号没有该医院的药品访问权限。</p>}
   {recipient&&capability.isSuccess&&capability.data.read&&<DrugSubmissions key={recipient.id} instance={recipient.id} ownerKey={ownerKey} canUploadContract={capability.data.contractUpload}
    workspace initialTab={canSubmit&&capability.data.submit?'new':'records'} canSubmit={canSubmit&&capability.data.submit}
    onOpenDrug={drugId=>{
     setCreate(false);
     setSelected({key:`${recipient.id}:${drugId}`,source:'HOSPITAL',hospitalName:recipient.name,instanceId:recipient.id,drugId,values:{}});
    }}/>}
  </DialogContent></Dialog>
 </section>;
}

// 账号/权限切换时卸载旧工作区，中止下载并清空选择、弹窗和草稿，避免旧会话结果串用。
export default function UnifiedDrugCatalog(props:{permissions:string[];ownerKey:string}){return <UnifiedDrugCatalogWorkspace key={`${props.ownerKey}:${[...props.permissions].sort().join('|')}`} {...props}/>;}
