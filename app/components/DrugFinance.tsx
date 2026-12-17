import ProcurementPagination from './drugremote/ProcurementPagination'
import {Dialog,DialogContent,DialogTitle,DialogDescription} from './ui/dialog'
import {useEffect,useState,useRef} from 'react'
import {listDrugInstances} from '../services/drugRemote'
import {requestJson} from '../lib/api'
import {createRequestId} from '../lib/requestId'
import {Button} from './ui/button'

type Row = Record<string, any>
function hundredths(value:unknown){
 const match=/^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(value))
 return match ? BigInt(match[1]!+(match[2]??'').padEnd(2,'0')) : null
}
function yuan(cents:bigint){
 return (cents/100n)+'.'+String(cents%100n).padStart(2,'0')
}
function includedTax(line:Row){
 const cents=hundredths(line.amount)
 const rate=hundredths(line.rate)
 if(cents===null||rate===null||rate>10000n)return ''
 // 含税价反算税额，按行四舍五入到分。
 const divisor=10000n+rate
 return yuan((cents*rate+divisor/2n)/divisor)
}
function sumLines(lines:Row[],key:'tax'|'amount'){
 let sum=0n
 for(const line of lines){
  const value=hundredths(line[key])
  if(value===null)return ''
  sum+=value
 }
 return lines.length?yuan(sum):''
}
type Kind = 'bill'|'invoice'|'voucher'
const eventNames:Record<string,string>={create:'创建',submit:'提交复核',review:'复核通过',issue:'正式出具',handoff:'移交财务',send:'发送对账',agree:'确认对账',confirm:'确认结算',dispute:'提出异议',withdraw:'撤回',cancel:'取消',approve:'审核通过',accept:'验收',reject:'驳回',resubmit:'重新提交'}
const titles = {bill:'结算单', invoice:'发票', voucher:'结算凭证'}
const states:Record<string,string> = {SENT:'待对账',DISPUTED:'异议处理中',AGREED:'待院方确认',CONFIRMED:'已确认',CANCELLED:'已取消',PENDING:'待审核',APPROVED:'审核通过',ACCEPTED:'已验收',REJECTED:'已驳回',VOID:'已作废',ISSUED:'已出具',HANDED:'已移交财务'}
const fields = {number:'发票号码',code:'发票代码（选填）',issued:'开票日期',seller:'销方名称',sellerTax:'销方税号',buyer:'购方名称',buyerTax:'购方税号',total:'价税合计',tax:'税额'}
const parse = (data:any)=>typeof data==='string'?JSON.parse(data):data||{}
function drug(line:Row){
 const s=parse(line.snapshot)
 return [s.supplyNo,s.inboundNo,s.drugName,s.spec,s.batchNo].filter(Boolean).join(' · ')
}
function encode(file:File){
 return new Promise<string>((resolve,reject)=>{
 const reader=new FileReader()
 reader.onload=()=>resolve(String(reader.result).split(',')[1] ?? '')
 reader.onerror=()=>reject(new Error('票据读取失败'))
 reader.readAsDataURL(file)
 })
}
function financeError(error:unknown){
 const text=error instanceof Error?error.message.trim():''
 if(/[\u4e00-\u9fff]/.test(text)&&!/Exception|PreparedStatement|jdbc|SQLState|SELECT\s+.+FROM|<html|\/api\//is.test(text))return text
 return '结算或发票操作未完成，请刷新核对单据状态；如仍失败，请联系管理员并提供单据号和操作时间'
}
export default function DrugFinance({invoice,permissions}:{invoice:boolean,permissions:string[]}){
 const [instances,setInstances]=useState<{id:string,name:string}[]>([])
 const [hospital,setHospital]=useState('')
 const [error,setError]=useState('')
 useEffect(()=>{listDrugInstances().then(items=>{setInstances(items);setHospital(items[0]?.id||'');if(!items.length)setError('暂无授权医院')}).catch(e=>setError(financeError(e)))},[])
 return <section className="space-y-3 text-sm">
 <select aria-label="医院" className="rounded border bg-white p-2" value={hospital} onChange={e=>setHospital(e.target.value)}>{instances.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</select>
 {error}{hospital&&<Ledger key={hospital + (invoice ? ':invoice' : ':settlement')} {...{hospital,invoice,permissions}}/>}</section>
}
function Ledger({hospital,invoice,permissions}:{hospital:string,invoice:boolean,permissions:string[]}){
 const [kind,setKind]=useState<Kind>(invoice?'invoice':'bill')
 const [page,setPage]=useState(0)
 const [rows,setRows]=useState<Row[]>([])
 const [listReady,setListReady]=useState(false)
 const [doc,select]=useState<Row>()
 const detailTrigger=useRef<HTMLButtonElement|null>(null)
 function closeDetails(){
  if(busy)return
  select(undefined)
  setError('')
  setReason('')
 }
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const [reason,setReason]=useState('')
 const [draft,edit]=useState<Row>()
 const [parts,allocate]=useState<Row[]>([])
 const taxTotal=sumLines(parts,'tax')
 const amountTotal=sumLines(parts,'amount')
 function changePart(index:number,key:string,value:string){
  allocate(parts.map((line,i)=>{
   if(i!==index)return line
   const next:Row={...line,[key]:value}
   if(key!=='tax')next.tax=includedTax(next)
   return next
  }))
 }
 const [file,attach]=useState<File>()
 const retry=useRef({body:'',key:''})
 const canBill=permissions.includes('drugs:finance:invoice')
 async function call(body:Row){
 const json=JSON.stringify(body)
 const read=['list','detail','file'].includes(body.action)
 if(!read&&retry.current.body!==json)retry.current={body:json,key:createRequestId()}
 const response=await requestJson<any>('/spd-instances/'+encodeURIComponent(hospital)+'/drugs/finance',{method:'POST',headers:{'Idempotency-Key':read?createRequestId():retry.current.key},body:json})
 if(!read)retry.current={body:'',key:''}
 return response.data
 }
 async function run(task:()=>Promise<void>){
 setBusy(true);setError('')
 try{await task()}catch(e){setError(financeError(e))}finally{setBusy(false)}
 }
 async function refresh(){
 setListReady(false)
 select(undefined);setReason('');setRows([])
 const results:Row[]=[]
 for(let index=0;;index++){
 const batch:Row[]=await call({kind,action:'list',page:index})
 if(batch.length && results.some(r=>r.id===batch[0]?.id))throw Error('列表数据已变化，请刷新后重试')
 results.push(...batch)
 if(batch.length<50)break
 }
 setRows(results)
 setListReady(true)
 setPage(current=>Math.min(current,Math.max(0,Math.ceil(results.length/10)-1)))
 }
 useEffect(()=>{void run(refresh)},[kind])
 function start(old?:Row){
 edit(old?{...parse(old.details),id:old.id,revision:old.revision,org:old.org_id}:{type:'电子发票'})
 allocate(old?old.lines.map((l:Row)=>({...l,id:l.line_id})):[])
 attach(undefined);select(undefined);setError('');setKind('bill');setPage(0)
 }
 function submit(){
 void run(async()=>{
 if(!taxTotal||!amountTotal)throw Error('请检查明细金额、税率和税额，最多保留两位小数')
 if(hundredths(draft?.total)!==hundredths(amountTotal))throw Error('价税合计与明细含税金额不符，请核对票面金额和分摊明细')
 const body:Row={...draft,tax:taxTotal,kind:'invoice',action:draft?.id?'resubmit':'create',lines:parts.map(({id,amount,tax,rate})=>({id,amount,tax,rate}))}
 if(body.type!=='纸质发票'){
 if(!file||file.size>5242880)throw Error('请选择 5 MiB 以内的电子票据')
 body.filename=file.name;body.content=await encode(file)
 }
 await call(body);edit(undefined);attach(undefined)
 const wasInvoice=kind==='invoice'
 setKind('invoice');setPage(0)
 if(wasInvoice)await refresh()
 })
 }
 const input='border rounded p-2 bg-white w-full'
 const details=doc&&<section className="space-y-3 rounded border p-3">
 <h3>{titles[kind]} #{doc.id} · {states[doc.status]} · 版本 {doc.revision}</h3>
 {kind==='invoice'&&<><p>{parse(doc.details).type} · 已登记 · 审核 {doc.status==='REJECTED'?'驳回':doc.status==='PENDING'?'待审核':states[doc.status]} · 验收 {doc.status==='ACCEPTED'?'已验收':'未验收'} · 付款由财务处理</p>
 <p>{Object.entries(fields).map(([k,label])=>label+' '+(parse(doc.details)[k]||'—')).join(' · ')}</p>
 {parse(doc.details).type==='纸质发票'?<p>{parse(doc.details).handoff}</p>:<Button variant="outline" onClick={()=>run(async()=>{
 const f=await call({kind,action:'file',id:doc.id})
 const a=document.createElement('a');a.href='data:application/octet-stream;base64,'+f.content;a.download=f.filename;a.click()
 })}>下载原件</Button>}
 {canBill&&doc.status==='REJECTED'&&<Button onClick={()=>start(doc)}>修改重提</Button>}</>}
 {kind==='voucher'&&<p>凭证金额 {doc.amount} 元 · 此凭证不代表已经付款</p>}
 {(doc.lines||parse(doc.snapshot).invoices?.flatMap((v:Row)=>v.lines.map((l:Row)=>({...l,number:v.invoice.number})))||[]).map((l:Row,i:number)=>{
 const balance=(Number(l.amount)-Number(l.invoiced)-Number(l.occupied)).toFixed(2)
 return <div key={i} className="flex flex-wrap items-center gap-2 border-t py-2">
 {l.number} {drug(l)} · 金额 {l.amount} 元
 {kind==='bill'?<> · 数量 {l.qty} · 待审核 {l.occupied} · 已开 {l.invoiced} · 可开 {balance}
 {draft&&doc.status==='CONFIRMED'&&<Button size="sm" disabled={Number(balance)<=0||parts.some(v=>v.id===l.id)||!!parts.length&&draft.org!==doc.org_id} onClick={()=>{edit({...draft,org:doc.org_id});allocate([...parts,{...l,amount:balance,tax:'',rate:''}])}}>加入发票</Button>}</>:<> · 税额 {l.tax} · 红冲 {l.credited}</>}
 </div>})}
 {doc.events.map((ev:Row,i:number)=><p key={i}>{ev.created_at} · {eventNames[ev.action]||'状态更新'} {ev.reason}</p>)}
 {!invoice&&kind==='bill'&&permissions.includes('drugs:finance:confirm')&&<div className="flex gap-2">
 {doc.status==='SENT'&&<input className={input} placeholder="提出异议请填写原因" value={reason} onChange={e=>setReason(e.target.value)}/>}
 {(doc.status==='SENT'?['agree','dispute']:['DISPUTED','AGREED'].includes(doc.status)?['withdraw']:[]).map(action=><Button key={action} disabled={action==='dispute'&&!reason.trim()} onClick={()=>run(async()=>{await call({kind,action,org:doc.org_id,id:doc.id,revision:doc.revision,reason:action==='dispute'?reason:''});await refresh()})}>{action==='agree'?'确认对账':action==='dispute'?'提出异议':'撤回'}</Button>)}</div>}
 </section>
 return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-lg border bg-white p-4 [&_td]:p-2 [&_th]:p-2 [&_tr]:border-b">
 <div className="flex flex-wrap items-center gap-2">
 {!invoice&&(['bill','voucher'] as Kind[]).map(k=><Button key={k} variant={kind===k?'default':'outline'} onClick={()=>{setKind(k);setPage(0)}}>{titles[k]}</Button>)}
 {invoice&&canBill&&!draft&&listReady&&<Button onClick={()=>start()}>登记已开发票</Button>}
 <Button variant="outline" onClick={()=>run(refresh)}>刷新{titles[kind]}</Button>
 {busy&&'处理中…'}</div>
 {draft&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();submit()}}>
 <h3>登记发票 · 从下方已确认结算单选择明细，可跨单分摊</h3>
 <div className="grid gap-3 md:grid-cols-3">
 {Object.entries(fields).map(([k,label])=><label key={k}>{label}<input required={k!=='code'} className={input} type={k==='issued'?'date':'text'} readOnly={k==='tax'} placeholder={k==='tax'?'按明细自动汇总':undefined} value={k==='tax'?taxTotal:draft[k]??''} onChange={e=>edit({...draft,[k]:e.target.value})}/></label>)}
 <select aria-label="票种" className={input} value={draft.type} onChange={e=>edit({...draft,type:e.target.value})}><option>电子发票</option><option>纸质发票</option></select>
 {draft.type==='纸质发票'?<input required className={input} placeholder="纸票交接记录" value={draft.handoff||''} onChange={e=>edit({...draft,handoff:e.target.value})}/>:<input required aria-label="发票原件" type="file" accept=".pdf,.ofd,.xml" onChange={e=>attach(e.target.files?.[0])}/>}</div>
 {!!parts.length&&<p className="text-muted-foreground">税率填 13 表示 13%。税额按含税金额自动计算，可按票面调整尾差。修改金额或税率后会重新计算。</p>}
 {parts.map((p,i)=><div key={p.id} className="flex items-center gap-2"><span className="flex-1">{drug(p)}</span>
 {['含税金额','税率 %','税额'].map((label,n)=>{const k=['amount','rate','tax'][n]!;return <label className="w-28" key={k}>{label}<input className={input} required type="number" min="0" max={k==='rate'?100:undefined} step="0.01" value={p[k]} onChange={e=>changePart(i,k,e.target.value)}/></label>})}
 <Button type="button" variant="outline" onClick={()=>allocate(parts.filter(v=>v.id!==p.id))}>移除</Button></div>)}
 {amountTotal&&draft.total&&hundredths(draft.total)!==hundredths(amountTotal)&&<p className="text-red-600">明细含税金额合计 {amountTotal} 元，与价税合计不一致，请核对。</p>}
 <Button type="submit" disabled={!parts.length}>{draft.id?'重新提交':'提交院方审核'}</Button> <Button type="button" variant="outline" onClick={()=>{edit(undefined);setKind('invoice');setPage(0)}}>取消登记</Button></form>}
 {error&&!doc&&<p role="alert" className="text-red-600">{error}</p>}
 <table className="w-full text-left"><thead><tr><th>序号</th><th>{titles[kind]}编号</th><th>期间 / 日期</th><th>含税金额（元）</th><th>状态</th><th>操作</th></tr></thead>
 <tbody>{rows.slice(page*10,page*10+10).map((r,i)=><tr key={r.id}><td>{page*10+i+1}</td><td>{r.number||'#'+r.id}</td><td>{r.period_start?r.period_start+' 至 '+r.period_end:r.issued||r.created_at}</td><td>{r.amount}</td><td>{states[r.status]}</td>
 <td><Button variant="outline" size="sm" aria-haspopup="dialog" onClick={event=>{
  detailTrigger.current=event.currentTarget
  void run(async()=>{setReason('');select(await call({kind,action:'detail',id:r.id}))})
 }}>查看明细</Button></td></tr>)}</tbody></table>
 {!rows.length&&!busy&&!error&&<p>暂无{titles[kind]}</p>}
 <ProcurementPagination label={titles[kind]+'分页'} currentPage={page} pageSize={10} total={rows.length} busy={busy}
 previousLabel="上一页" nextLabel="下一页" summary={'共 '+rows.length+' 条'} onPageChange={n=>{select(undefined);setPage(n)}}/>
 {doc&&<Dialog open onOpenChange={open=>{if(!open)closeDetails()}}>
 <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-4xl text-sm" onCloseAutoFocus={event=>{
  if(detailTrigger.current?.isConnected){event.preventDefault();detailTrigger.current.focus({preventScroll:true})}
 }}>
 <DialogTitle>{titles[kind]}明细</DialogTitle>
 <DialogDescription>{draft?'可连续选择多条明细，完成后返回发票登记。':'查看药品批次、金额和流转记录。'}</DialogDescription>
 <fieldset disabled={busy} className="min-w-0 break-words">{details}</fieldset>
 {error&&<p role="alert" className="text-red-600">{error}</p>}
 <div className="flex justify-end"><Button variant="outline" disabled={busy} onClick={closeDetails}>
 {draft?'返回发票登记':'关闭明细'}
 </Button></div>
 </DialogContent></Dialog>}
 </fieldset>
}
