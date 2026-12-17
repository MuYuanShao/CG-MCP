import {useState,type ReactNode} from 'react'
import {useQuery} from '@tanstack/react-query'
import {Download,RefreshCw} from 'lucide-react'
import {requestJson,requestBlob} from '../../lib/api'
import {Button} from '../ui/button'
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '../ui/dialog'
import ProcurementPagination from './ProcurementPagination'

const views={summary:'库存汇总',batch:'批次库存',expiry:'近效期与过期',deadline:'退货期限提醒',missing:'资料待核实',sync:'对账与同步记录'}
type View=keyof typeof views
type Batch={
 contractExpiry?:string;returnMonths?:number;ordinaryDeadline?:string;nearDeadline?:string
 id:string;drugId:string;drugName:string|null;drugCode:string|null;spec:string|null;manufacturer:string|null;unit:string|null
 batchNo:string|null;expiryDate:string|null;wholeQuantity:number;splitPackageCount:number;inTransitQuantity:number;batches?:number
}
type Sync={balanceCheck?:'OPENING'|'MATCHED'|'ADJUSTED';id:string;state:string;createdAt:string;observedAt:string|null;batches:number|null;changed:number|null;message:string|null}
type Page<T>={today:string;rows:T[];total:number;asOf:string}
type Detail={today:string;batch:Batch;sources:{purchaseNo:string;supplyNo:string;inboundNo:string;productionDate:string;acceptedQty:number;confirmedAt:string}[]
 flows:{createdAt:string;kind:string;wholeDelta:number;splitDelta:number;transitDelta:number}[]}
const empty={keyword:'',batchNo:'',expiryFrom:'',expiryTo:''}
const labels={keyword:'药品名称或编码',batchNo:'生产批号',expiryFrom:'有效期从',expiryTo:'有效期至'}
const time=(s?:string|null)=>s?new Date(s).toLocaleString('zh-CN',{hour12:false}):'—'
function message(e:unknown){
 const s=e instanceof Error?e.message:''
 return /[\u4e00-\u9fff]/.test(s)&&!/exception|select .* from|jdbc|<html|\/api\//i.test(s)?s:'库存操作未完成，请检查医院连接和访问权限后重试'
}
function pager(page:number,total:number,change:(p:number)=>void){
 return <ProcurementPagination label="库存分页" pageSize={20} currentPage={page} total={total}
   summary={<>共 {total} 条</>} onPageChange={change} previousLabel="上一页" nextLabel="下一页"/>
}
const table='w-full whitespace-nowrap text-left [&_td]:p-2 [&_th]:p-2 [&_th]:font-medium [&_thead]:bg-muted/60 [&_tr]:border-b'
function Due({date,today,expiry=false}:{date?:string|null;today:string;expiry?:boolean}){
 if(!date)return <span className="text-muted-foreground">未提供</span>
 const days=(Date.parse(date)-Date.parse(today))/86400000
 const label=days<0?(expiry?'已过期':'已截止'):days===0?(expiry?'今天到期':'今天截止'):'剩余 '+days+' 天'
 return <div>{date}<div className={days<=0?'text-red-600':days<(expiry?90:31)?'text-amber-700':'text-muted-foreground'}>{label}</div></div>
}
function Near({r,today}:{r:Batch;today:string}){
 if(!r.expiryDate)return <>缺实物效期</>
 if(!r.contractExpiry||!r.returnMonths||!r.nearDeadline)return <>缺有效合同或条款</>
 if(r.contractExpiry<today)return <span className="text-red-600">合同已过期</span>
 return <><Due date={r.nearDeadline} today={today}/>{r.contractExpiry<r.nearDeadline&&<div className="text-amber-700">合同先到期 · {r.contractExpiry}</div>}</>
}
function StockTable({rows,summary,page,open,today}:{today:string;rows:Batch[];summary:boolean;page:number;open:(row:Batch)=>void}){
 return <div className="overflow-x-auto"><table className={table}>
 <thead><tr>{['序号','院内编码 / 药品','规格 / 厂家','采购单位',summary?'批次数':'批号',summary?'最近有效期':'有效期',...(summary?[]:['近效期最迟申请日','普通退换货截止日']),'整包装在库','拆零包装','调拨在途','操作'].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{rows.map((r,i)=><tr key={summary?r.drugId:r.id}>
 <td>{page*20+i+1}</td><td>{r.drugName||'待核实'}<div className="text-muted-foreground">{r.drugCode||'—'}</div></td>
 <td className="max-w-56 whitespace-normal">{r.spec||'—'}<div className="text-muted-foreground">{r.manufacturer||'—'}</div></td>
 <td>{r.unit||'—'}</td><td>{summary?r.batches:r.batchNo||'待核实'}</td><td><Due date={r.expiryDate} today={today} expiry/></td>{!summary&&<><td><Near r={r} today={today}/></td><td><Due date={r.ordinaryDeadline} today={today}/></td></>}
 <td>{r.wholeQuantity}</td><td>{r.splitPackageCount}</td><td>{r.inTransitQuantity}</td>
 <td className="sticky right-0 bg-white"><Button variant="outline" size="sm" aria-haspopup="dialog" onClick={()=>open(r)}>{summary?'查看批次':'查看明细'}</Button></td>
 </tr>)}</tbody></table></div>
}
type Difference={id:string;drugName:string;drugCode:string;batchNo:string;expiryDate:string;
 wholeBefore:number;wholeAfter:number;splitBefore:number;splitAfter:number;transitBefore:number;transitAfter:number}
function History({rows,open}:{rows:Sync[];open:(s:Sync)=>void}){
 const results={OPENING:'期初建账',MATCHED:'余额一致',ADJUSTED:'已校正并核对'}
 return <div className="overflow-x-auto"><table className={table}>
 <thead><tr>{['同步时间','院方快照时间','对账结果','当前批次','变动批次','说明','操作'].map(k=><th key={k}>{k}</th>)}</tr></thead>
 <tbody>{rows.map(r=><tr key={r.id}><td>{time(r.createdAt)}</td><td>{time(r.observedAt)}</td>
 <td className={r.state==='SUCCESS'?'text-emerald-700':'text-red-600'}>{r.state!=='SUCCESS'?'同步失败':r.balanceCheck?results[r.balanceCheck]:'历史同步成功'}</td>
 <td>{r.batches??'—'}</td><td>{r.changed??'—'}</td><td>{r.message||'完整快照'}</td>
 <td>{r.state==='SUCCESS'&&(r.changed??0)>0?<Button size="sm" variant="outline" aria-haspopup="dialog" onClick={()=>open(r)}>查看变动</Button>:'—'}</td></tr>)}</tbody></table></div>
}
function Changes({run,base,ownerKey,close}:{run:Sync;base:string;ownerKey:string;close:()=>void}){
 const [page,setPage]=useState(0)
 const path=base+'/sync/'+run.id+'/differences?page='+page
 const query=useQuery({queryKey:['inventory-changes',ownerKey,path],gcTime:0,retry:false,
   queryFn:async({signal})=>(await requestJson<Page<Difference>>(path,{signal})).data})
 return <Dialog open onOpenChange={v=>{if(!v)close()}}>
 <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-5xl">
 <DialogTitle>库存变动明细 · {time(run.createdAt)}</DialogTitle>
 <DialogDescription>同步前 → 同步后。数量为两次快照间的净变化，包含正常业务变动。</DialogDescription>
 {query.isPending&&<p>正在读取变动记录…</p>}
 {query.isError&&<p role="alert">{message(query.error)}</p>}
 {query.isSuccess&&<><div className="overflow-x-auto text-sm"><table className={table}>
 <thead><tr>{['序号','药品 / 编码','批号','有效期','整包装','拆零包装','调拨在途'].map(k=><th key={k}>{k}</th>)}</tr></thead>
 <tbody>{query.data.rows.map((d,i)=><tr key={d.id}><td>{page*20+i+1}</td><td>{d.drugName} · {d.drugCode}</td>
 <td>{d.batchNo||'—'}</td><td>{d.expiryDate||'—'}</td>
 <td>{d.wholeBefore} → {d.wholeAfter}</td><td>{d.splitBefore} → {d.splitAfter}</td><td>{d.transitBefore} → {d.transitAfter}</td></tr>)}</tbody>
 </table></div>{pager(page,query.data.total,setPage)}</>}
 <Button className="justify-self-end" onClick={close}>关闭</Button>
 </DialogContent></Dialog>
}
function Sources({data}:{data:Detail}){
 const r=data.batch
 return <div className="min-w-0 space-y-3">
 <p>{r.drugName} · {r.spec} · 批号 {r.batchNo||'待核实'} · 有效期 {r.expiryDate||'待核实'}</p>
 <p>整包装在库 {r.wholeQuantity}　拆零包装 {r.splitPackageCount}　调拨在途 {r.inTransitQuantity}</p>
  <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-3">
  <div>合同有效期<div>{r.contractExpiry||'未提供'}</div>{r.returnMonths?'提前 '+r.returnMonths+' 个月申请':'未提供近效期条款'}</div>
  <div>近效期最迟申请日<div><Near r={r} today={data.today}/></div></div>
  <div>普通退换货截止日<Due date={r.ordinaryDeadline} today={data.today}/></div>
 </div>
 <h3 className="font-medium">入库来源</h3>
 <p className="text-muted-foreground">原入库行实收量仅供核对，不能作为本批次的当前余额。</p>
 <div className="overflow-x-auto"><table className={table}><thead><tr>{['采购单','供货单','入库单','生产日期','原行实收','整单确认时间'].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{data.sources.map((s,i)=><tr key={i}><td>{s.purchaseNo||'—'}</td><td>{s.supplyNo||'—'}</td><td>{s.inboundNo}</td><td>{s.productionDate||'—'}</td><td>{s.acceptedQty}</td><td>{time(s.confirmedAt)}</td></tr>)}</tbody></table></div>
 <h3 className="font-medium">最近 20 次库存变动</h3>
 <div className="overflow-x-auto"><table className={table}><thead><tr>{['时间','类型','整包装变化','拆零包装变化','在途变化'].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{data.flows.map((f,i)=><tr key={i}><td>{time(f.createdAt)}</td><td>{f.kind==='OPENING'?'期初库存':'同步调整'}</td><td>{f.wholeDelta}</td><td>{f.splitDelta}</td><td>{f.transitDelta}</td></tr>)}</tbody></table></div>
 </div>
}
export default function InventoryLedger({instance,ownerKey,toolbar,canExport}:{instance:string;ownerKey:string;toolbar:ReactNode;canExport:boolean}){
 const base='/spd-instances/'+encodeURIComponent(instance)+'/drugs/inventory/ledger'
 const [view,setView]=useState<View>('summary')
 const [input,setInput]=useState(empty),[filters,setFilters]=useState(empty)
 const [page,setPage]=useState(0),[subpage,setSubpage]=useState(0)
 const [drug,setDrug]=useState<Batch>(),[batch,setBatch]=useState<Batch>()
 const [run,setRun]=useState<Sync>()
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const prefix=['inventory-ledger',ownerKey,instance]
 const params=new URLSearchParams(view==='sync'?{}:Object.entries(filters).filter(([,v])=>v.trim()))
 const query=useQuery({queryKey:[...prefix,view,page,filters],refetchInterval:run||drug||batch||busy?false:60000,retry:false,gcTime:0,
   queryFn:async({signal})=>(await requestJson<Page<Batch>|Page<Sync>>(base+'?view='+view+'&page='+page+'&'+params,{signal})).data})
 const batches=useQuery({queryKey:[...prefix,'drug',drug?.drugId,subpage,filters],enabled:!!drug,retry:false,gcTime:0,
   queryFn:async({signal})=>(await requestJson<Page<Batch>>(base+'?view=batch&page='+subpage+'&drugId='+drug!.drugId+'&'+params,{signal})).data})
 const detail=useQuery({queryKey:[...prefix,'detail',batch?.id],enabled:!!batch,retry:false,gcTime:0,
   queryFn:async({signal})=>(await requestJson<Detail>(base+'/batch/'+batch!.id,{signal})).data})
 const data=query.isSuccess?query.data:undefined
 async function perform(action:'sync'|'export'|'refresh'){
  setBusy(true);setError('');setNotice('')
  try{
   if(action==='export'){
    const {blob,fileName}=await requestBlob(base+'/export?view='+view+'&'+params)
    const a=document.createElement('a')
    a.href=URL.createObjectURL(blob);a.download=fileName;a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    return
   }
   if(action==='sync'){
    await requestJson(base+'/sync',{method:'POST'})
    setNotice('院方库存已同步')
   }
   if(page&&action==='sync')setPage(0)
   else await query.refetch()
  }catch(e){
   setError(message(e))
   if(action==='sync')await query.refetch()
  }finally{setBusy(false)}
 }
 const drill=!!drug&&!batch
 const active=drill?batches:detail
 return <fieldset className="min-w-0 space-y-3 text-sm" disabled={busy||query.isFetching}>
 <div className="flex flex-wrap items-center gap-2">{toolbar}
 <Button className="ml-auto" onClick={()=>perform('sync')}>{busy?'处理中…':view==='sync'?'对账并同步':'同步院方库存'}</Button>
 <Button variant="outline" onClick={()=>perform('refresh')}><RefreshCw className="size-4"/>刷新</Button></div>
 <div className="min-w-0 space-y-4 rounded-lg border bg-white p-4">
 <div className="flex flex-wrap items-center gap-2">{(Object.keys(views) as View[]).map(k=><Button key={k} variant={view===k?'default':'outline'} onClick={()=>{setView(k);setPage(0);setError('');setNotice('')}}>{views[k]}</Button>)}
 {data&&<span className="ml-auto text-muted-foreground">{data.asOf?'上次成功同步的院方快照 · '+time(data.asOf):'尚未初始化'}</span>}</div>
 {view!=='sync'&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>{
  e.preventDefault();setError('');setNotice('')
  if(input.expiryFrom&&input.expiryTo&&input.expiryFrom>input.expiryTo){setError('有效期开始日期不能晚于结束日期');return}
  if(page===0&&JSON.stringify(input)===JSON.stringify(filters))void query.refetch()
  setFilters(input);setPage(0)
 }}>
 {(Object.keys(labels) as (keyof typeof labels)[]).map(k=><label className="grid gap-1" key={k}>{labels[k]}
 <input type={k.startsWith('expiry')?'date':'text'} maxLength={100} className="h-9 w-40 rounded-md border bg-muted/50 px-2" value={input[k]} onChange={e=>setInput({...input,[k]:e.target.value})}/></label>)}
 <Button type="submit">查询</Button><Button type="button" variant="outline" onClick={()=>{setPage(0);setInput(empty);setFilters(empty);setError('')}}>重置</Button>
 {canExport&&<Button type="button" variant="outline" disabled={!data?.total} onClick={()=>perform('export')}><Download className="size-4"/>导出 Excel</Button>}
 </form>}
 {error&&<p role="alert" className="text-red-600">{error}</p>}
 {notice&&<p role="status" className="text-emerald-700">{notice}</p>}
 {query.isFetching&&<p role="status">正在读取库存台账…</p>}
 {query.isError&&<p role="alert">{message(query.error)}</p>}
 {data&&<>
 {view!=='sync'&&<p className="text-xs text-muted-foreground">仅显示本供应商已核实来源的院内库存。拆零按仍有在柜子码的原包装计数，不能折算为可退数量。刷新仅读取本地台账，需立即更新请点击「同步院方库存」。</p>}
  {view==='sync'&&<p>按院方最新库存核对并更新本地余额，不修改院方库存。变动批次包含正常出入库。</p>}
 {view==='expiry'&&<p>显示剩余效期不足 90 天和已过期的批次。</p>}
 {view==='deadline'&&<p>显示未来 30 天内到期或已截止的退货期限。近效期申请按实物效期倒推合同月数，截止当天仍须合同有效。最终以院方审核为准。</p>}
 {view==='missing'&&<p>实物效期、退换货日期或近效期条款不全，或合同已过期。请核对院方最新合同和入库资料。</p>}
 {!data.rows.length?<p className="py-8 text-center text-muted-foreground">{view==='sync'?'暂无同步记录':data.asOf?'当前条件下没有库存批次':'首次使用请点击「同步院方库存」导入历史库存。'}</p>:
 view==='sync'?<History rows={data.rows as Sync[]} open={setRun}/>:<StockTable today={data.today} rows={data.rows as Batch[]} summary={view==='summary'} page={page}
 open={r=>{setSubpage(0);if(view==='summary')setDrug(r);else setBatch(r)}}/>}
 {pager(page,data.total,setPage)}
 </>}
 </div>
 {run&&<Changes run={run} base={base} ownerKey={ownerKey} close={()=>setRun(undefined)}/> }
 {(drug||batch)&&<Dialog open onOpenChange={open=>{if(!open){setDrug(undefined);setBatch(undefined)}}}>
 <DialogContent className="max-h-[88dvh] overflow-y-auto text-sm sm:max-w-6xl">
 <DialogTitle>{drill?'药品批次':'库存明细'} · {(batch||drug)?.drugName}</DialogTitle>
 <DialogDescription>当前医院 · 本供应商自供库存</DialogDescription>
 {active.isPending&&<p>正在加载…</p>}{active.isError&&<p role="alert">{message(active.error)}</p>}
 {drill&&batches.isSuccess&&<><StockTable today={batches.data.today} rows={batches.data.rows} summary={false} page={subpage} open={setBatch}/>{pager(subpage,batches.data.total,setSubpage)}</>}
 {batch&&detail.isSuccess&&<Sources data={detail.data}/>}
 <div className="flex justify-end gap-2">{batch&&drug&&<Button variant="outline" onClick={()=>setBatch(undefined)}>返回批次</Button>}
 <Button onClick={()=>{setDrug(undefined);setBatch(undefined)}}>关闭</Button></div>
 </DialogContent></Dialog>}
 </fieldset>
}

