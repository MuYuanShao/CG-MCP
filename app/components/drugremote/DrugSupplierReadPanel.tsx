import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { decideSupplierReturn, type SupplierReturn, getSupplierReturn, listSupplierReturns, listSupplierStock } from '../../services/drugRemote';
import { createRequestId } from '../../lib/requestId';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import DrugReturnSign, { clearReturnSignKey } from './DrugReturnSign';
import DrugReturnBatchSign from './DrugReturnBatchSign';

const statusLabels:Record<string,string>={APPROVED:'院方已批准，待出库',SHIPPED:'院方已出库，待签收',SIGNED:'已签收',PARTIAL:'部分签收',DISPUTED:'争议待院方处理',DISPUTE_CLOSED:'争议已关闭'};
function returnLabel(order: SupplierReturn) {
  if (order.supplierDecision === 'DECLINED') return '供应商已驳回';
  if (order.status === 'APPROVED') return order.supplierDecision === 'AGREED' ? '已同意，待院方出库' : '待供应商确认';
  if (order.status === 'SHIPPED' && !order.dispatched && !order.batchReceiptStatus) return '待院方登记交运';
  return statusLabels[order.batchReceiptStatus ?? order.status] || order.status;
}

export default function DrugSupplierReadPanel({instance,ownerKey,mode,canSign=false}:{instance:string;ownerKey:string;mode:'inventory'|'returns';canSign?:boolean}) {
  const [search,setSearch]=useState(''),[keyword,setKeyword]=useState(''),[page,setPage]=useState(0);
  const [selected,setSelected]=useState<number|null>(null);
  const [logisticsId,setLogisticsId]=useState<number|null>(null);
  const stock=useQuery({queryKey:['supplier-drug-stock',instance,ownerKey,keyword,page],
    queryFn:({signal})=>listSupplierStock(instance,page,keyword,signal),enabled:mode==='inventory',staleTime:0});
  const returns=useQuery({queryKey:['supplier-drug-returns',instance,ownerKey,keyword,page],
    queryFn:({signal})=>listSupplierReturns(instance,page,keyword,signal),enabled:mode==='returns',staleTime:0});
  const query=mode==='inventory'?stock:returns;
  const stockData=mode==='inventory'&&stock.isSuccess&&!stock.isFetching?stock.data:null;
  const returnData=mode==='returns'&&returns.isSuccess&&!returns.isFetching?returns.data:null;
  const total=stockData?.totalElements??returnData?.totalElements??0;
  return <section className="space-y-4 rounded border bg-white p-4" aria-label={mode==='inventory'?'本供应商院内药品库存':'院方药品退货单'}>
    <form className="flex flex-wrap gap-3" onSubmit={event=>{event.preventDefault();setSelected(null);setPage(0);setKeyword(search.trim());
      if(search.trim()===keyword&&page===0)void query.refetch();}}>
      <label>查询<input className="ml-2 rounded border p-2" maxLength={100} value={search} onChange={event=>setSearch(event.target.value)} placeholder={mode==='inventory'?'药品编码、名称或批号':'退货单号、药品编码或名称'} /></label>
      <Button type="submit" disabled={query.isFetching}>查询</Button>
      <Button type="button" variant="outline" disabled={query.isFetching} onClick={()=>void query.refetch()}>刷新记录</Button>
    </form>
    {query.isFetching&&<p role="status">正在读取院方记录…</p>}
    {query.isError&&<p role="alert">无法读取院方记录：{query.error.message}。请核对医院服务后重试。</p>}
    {stockData&&<>
      <p>整包装在库 {stockData.summary.wholeQuantity} · 已拆零包装 {stockData.summary.splitPackageCount} · 院内调拨在途 {stockData.summary.inTransitQuantity}</p>
      <p className="text-sm text-slate-500">按确认接收的实物码核对本供应商来源，来源不明或有冲突的历史码不纳入。整包装数量不等于可采购或可退数量；拆零仅计有在柜子码的包装，不折算剩余制剂。院内库位及逐盒追溯码不在此展示。</p>
      <p className="text-sm">查询时间：{stockData.asOf}</p>
      {stockData.content.length===0?<p>当前查询范围内，没有可核验为本供应商供入的在库、拆零或院内调拨在途药品。</p>
        :<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['院内编码 / 药品','规格','批号 / 效期','整包装在库','已拆零包装','调拨在途'].map(label=><th className="p-2" key={label}>{label}</th>)}</tr></thead>
          <tbody>{stockData.content.map((row,index)=><tr className="border-t" key={`${row.drugId}:${row.batchNo}:${row.expiryDate}:${index}`}>
            <td className="p-2">{row.drugCode||'未记录'} / {row.drugName||'历史药品'}</td><td className="p-2">{row.spec||'未记录'}</td>
            <td className="p-2">{row.batchNo||'待核实'} / {row.expiryDate?.slice(0,10)||'待核实'}</td>
            <td className="p-2">{row.wholeQuantity}</td><td className="p-2">{row.splitPackageCount}</td><td className="p-2">{row.inTransitQuantity}</td>
          </tr>)}</tbody></table></div>}
    </>}
    {returnData&&<>
      {returnData.content.length===0?<p>当前查询范围内没有院方已批准的本人退货单。</p>:<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['退货单号','药品','申请数量','实际出库','原因','状态','操作'].map(label=><th className="p-2" key={label}>{label}</th>)}</tr></thead>
        <tbody>{returnData.content.map(row=><tr className="border-t" key={row.id}><td className="p-2">{row.returnNumber}</td>
          <td className="p-2">{row.drugCode||'未记录'} / {row.drugName}</td><td className="p-2">{row.quantity} {row.unit}</td>
          <td className="p-2">{row.outboundQuantity==null?(row.status==='APPROVED'?'待出库':'待核实'):`${row.outboundQuantity} ${row.unit||'包装'}`}</td>
          <td className="p-2">{row.returnReason}</td><td className="p-2">{returnLabel(row)}</td>
          <td className="p-2 whitespace-nowrap"><Button variant="outline" onClick={()=>setSelected(row.id)}>查看退货详情</Button>
            {['SHIPPED','SIGNED'].includes(row.status) &&
              <Button variant="link" onClick={()=>setLogisticsId(row.id)}>查看物流</Button>}
          </td></tr>)}</tbody></table></div>}
      {logisticsId !== null && <ReturnLogistics instance={instance} ownerKey={ownerKey} id={logisticsId} close={()=>setLogisticsId(null)} />}
    </>}
    {(stockData||returnData)&&<div className="flex gap-3"><span>共 {total} 条</span><Button variant="outline" disabled={page===0} onClick={()=>setPage(value=>value-1)}>上一页</Button>
      <Button variant="outline" disabled={(page+1)*20>=total} onClick={()=>setPage(value=>value+1)}>下一页</Button></div>}
    {mode==='returns'&&selected!==null&&<ReturnDetail key={selected} id={selected} instance={instance} ownerKey={ownerKey} canSign={canSign} close={()=>setSelected(null)} />}
  </section>;
}
function ReturnLogistics({instance,ownerKey,id,close}:{instance:string;ownerKey:string;id:number;close:()=>void}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey:['supplier-drug-returns',instance,ownerKey,'detail',id,0],
    queryFn:({signal})=>getSupplierReturn(instance,id,0,signal),
  });
  const data = query.data;
  return <Dialog open onOpenChange={open=>{if (!open) close();}}>
    <DialogContent className="max-h-[85vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>退货物流 · {data?.order.returnNumber}</DialogTitle>
        <DialogDescription>院方登记的交运记录与供应商签收进度</DialogDescription>
      </DialogHeader>
      {query.isLoading && <p>正在查询交运记录…</p>}
      {query.isError && <p role="alert">{query.error.message}</p>}
      {data && <>
        <p className="font-medium">{returnLabel(data.order)} · 已出库 {data.order.outboundQuantity ?? '待核实'} {data.order.unit}</p>
        {data.dispatches?.length ? <ol className="space-y-3">{data.dispatches.map(event=>
          <li key={event.id} className="space-y-1 border-l-2 pl-3 break-words">
            <p>{event.dispatchedAt?.replace('T',' ')} · {event.carrier || '线下交接'}</p>
            {event.trackingNumber && <p className="select-all">运单号 {event.trackingNumber}</p>}
            {event.handoffNote && <p>交接说明 {event.handoffNote}</p>}
          </li>)}</ol> : <p>院方尚未登记交运记录。</p>}
        {data.receiptLines?.map(line=><p key={line.eventId+'-'+line.batchLineId}>
          {line.recordedAt?.replace('T',' ')} · {line.drugName} · 实收 {line.receivedQuantity} · 异常 {line.disputedQuantity}
        </p>)}
        {data.order.signedAt && <p>签收时间 {data.order.signedAt.replace('T',' ')}</p>}
      </>}
      <Button variant="outline" disabled={query.isFetching} onClick={()=>void client.invalidateQueries({queryKey:['supplier-drug-returns',instance,ownerKey]})}>刷新物流</Button>
    </DialogContent>
  </Dialog>;
}

function ReturnDetail({instance,ownerKey,id,canSign,close}:{instance:string;ownerKey:string;id:number;canSign:boolean;close:()=>void}) {
  const [page,setPage]=useState(0);
  const [signedMessage,setSignedMessage]=useState('');
  const client=useQueryClient();
  const [reason,setReason] = useState('');
  const [deciding,setDeciding] = useState(false);
  const [decisionError,setDecisionError] = useState('');
  async function decide(decision: 'AGREED'|'DECLINED') {
    if (deciding) return;
    setDeciding(true);
    setDecisionError('');
    try {
      await decideSupplierReturn(instance,id,createRequestId(),decision,decision === 'DECLINED' ? reason.trim() : '');
    } catch (error) {
      setDecisionError(error instanceof Error ? error.message : '退货决定待核实，请刷新查看');
    } finally {
      await client.invalidateQueries({queryKey:['supplier-drug-returns',instance,ownerKey]});
      setDeciding(false);
    }
  }
  const query=useQuery({queryKey:['supplier-drug-returns',instance,ownerKey,'detail',id,page],
    queryFn:({signal})=>getSupplierReturn(instance,id,page,signal),staleTime:0});
  const data=query.isSuccess&&!query.isFetching?query.data:null;
  const batches = data?.applicationLines ?? [];
  const dispatched = data?.dispatches?.some(event => event.dispatchedAt &&
    ((event.carrier?.trim() && event.trackingNumber?.trim()) || event.handoffNote?.trim()));
  const supportsBatchSign = batches.length > 0 && batches.every(line => line.receivedQuantity !== undefined && line.disputedQuantity !== undefined);
  useEffect(()=>{if(query.isSuccess&&query.data.order.status==='SIGNED')clearReturnSignKey(instance,ownerKey,id);},[query.isSuccess,query.data,instance,ownerKey,id]);
  return <Dialog open onOpenChange={open=>{if(!open&&!deciding)close()}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-6xl text-sm">
    <DialogHeader>
      <DialogTitle>退货详情 {data?.order.returnNumber}</DialogTitle>
      <DialogDescription>查看退货批次、交运记录和签收进度。</DialogDescription>
    </DialogHeader>
    <section className="min-w-0 space-y-3 overflow-x-auto" aria-label="院方药品退货详情">
    <div className="flex gap-3"><Button variant="outline" onClick={close}>关闭退货详情</Button><Button variant="outline" disabled={query.isFetching} onClick={()=>void client.invalidateQueries({queryKey:['supplier-drug-returns',instance,ownerKey]})}>刷新退货详情</Button></div>
    {query.isFetching&&<p role="status">正在读取退货详情…</p>}{query.isError&&<p role="alert">{query.error.message}</p>}
    {signedMessage&&<p role="status" className="text-emerald-700">{signedMessage}</p>}
    {data&&<><h2>{data.order.returnNumber}</h2><p>{returnLabel(data.order)} · 申请退货 {data.order.quantity} {data.order.unit}</p>
      <p>实际出库：{data.order.outboundQuantity==null?(data.order.status==='APPROVED'?'待出库':'待核实'):`${data.order.outboundQuantity} ${data.order.unit||'包装'}`}</p>
      <p>退货原因：{data.order.returnReason}</p><p>院方记录的签收时间：{data.order.signedAt||'尚未签收'}</p>
      {data.order.supplierDecidedAt && <p>供应商处理时间 {data.order.supplierDecidedAt.replace('T',' ')} {data.order.supplierDecisionReason}</p>}
      {data.order.status === 'APPROVED' && !data.order.supplierDecision && canSign &&
        <section className="space-y-2" aria-label="处理退货申请">
          <p>同意后院方可扫码出库，收货时再核对实物。</p>
          <textarea className="w-full rounded border p-2" aria-label="驳回原因" placeholder="驳回时请填写原因"
            value={reason} maxLength={500} onChange={event=>setReason(event.target.value)} />
          <div className="flex gap-2">
            <Button disabled={deciding} onClick={()=>void decide('AGREED')}>同意退货</Button>
            <Button variant="outline" disabled={deciding || !reason.trim()} onClick={()=>void decide('DECLINED')}>驳回退货</Button>
          </div>
          {decisionError && <p role="alert">{decisionError}</p>}
        </section>}
      <section aria-label="退货物流" className="space-y-1">
        <h3 className="font-medium">退货物流</h3>
        {data.dispatches?.length ? <ul>{data.dispatches.map(event => <li key={event.id}>
          {event.dispatchedAt?.replace('T',' ')} · {[event.carrier,event.trackingNumber,event.handoffNote].filter(Boolean).join(' · ')}
        </li>)}</ul> : <p>{data.order.status === 'SHIPPED' ? '待院方登记交运，登记后方可签收。' : '暂无物流信息'}</p>}
      </section>
      {data.applicationLines?.length ? <table className="w-full text-left" aria-label="退货申请批次">
        <thead><tr><th>药品</th><th>批号 / 效期</th><th>申请量</th><th>已出库量</th>
          {supportsBatchSign && <><th>已签收量</th><th>累计异常量</th><th>待处理量</th></>}</tr></thead>
        <tbody>{data.applicationLines.map(line=><tr className="border-t" key={line.id}>
          <td className="p-2">{line.drugName}</td><td className="p-2">
            {line.batchNo||'—'} / {line.expiryDate?.slice(0,10)||'—'}
            {line.nearExpiryLastApplicationDate && <div>近效期最迟申请日 {line.nearExpiryLastApplicationDate.slice(0,10)}</div>}
          </td>
          <td>{line.requestedQuantity} {line.unit}</td><td>{line.outboundQuantity} {line.unit}</td>
          {supportsBatchSign && <><td>{data.order.status === 'SIGNED' ? line.outboundQuantity : line.receivedQuantity} {line.unit}</td>
            <td>{line.disputedQuantity} {line.unit}</td>
            <td>{data.order.status === 'SIGNED' ? 0 : Math.max(0, line.outboundQuantity - (line.receivedQuantity ?? 0) - (line.disputedQuantity ?? 0))} {line.unit}</td></>}
        </tr>)}</tbody>
      </table> : null}
      {data.order.status==='SHIPPED' && dispatched && canSign && supportsBatchSign && <DrugReturnBatchSign instance={instance} ownerKey={ownerKey}
        id={id} lines={batches} onRecorded={async status => {
          setSignedMessage(status === 'SIGNED' ? '全部出库批次已签收。' : status === 'DISPUTED' ? '本次登记已保存，异常待院方处理。' : '本次批次签收已保存。');
          await client.invalidateQueries({queryKey:['supplier-drug-returns',instance,ownerKey]});
        }} />}
      {data.order.status==='SHIPPED'&&dispatched&&(canSign?(!data.order.batchReceiptStatus && <DrugReturnSign instance={instance} ownerKey={ownerKey} id={id} onSigned={async()=>{
        setSignedMessage('签收已确认，院方状态为已签收。');
        await client.invalidateQueries({queryKey:['supplier-drug-returns',instance,ownerKey]});
      }}/>):<p>当前账号未获本医院的退货签收授权，可继续查询退货记录。</p>)}
      {!!data.receiptLines?.length && <section aria-label="分批签收与争议记录">
        <h3 className="font-medium">分批签收与争议记录</h3>
        <ul className="space-y-2">{data.receiptLines.map(line => <li key={`${line.eventId}:${line.batchLineId}`}>
          <p>{line.drugName} · {line.recordedAt?.replace('T',' ')} · 实收 {line.receivedQuantity} · 异常 {line.disputedQuantity}</p>
          {line.reason && <p>登记原因：{line.reason}</p>}
          {line.disputedQuantity > 0 && <p>{line.resolvedAt ? `院方已复核：${line.resolution}` : '待院方复核'}</p>}
        </li>)}</ul>
      </section>}
      {data.items.length===0?<p>{data.order.status==='APPROVED'?'院方尚未记录出库扫码明细。':'未查到扫码明细，请联系院方核对。'}</p>:<table className="w-full text-left"><thead><tr><th>药品</th><th>批号 / 效期</th><th>已扫码数量</th><th>状态</th></tr></thead><tbody>
        {data.items.map((row,index)=><tr className="border-t" key={index}><td className="p-2">{row.drugCode} / {row.drugName}</td><td className="p-2">{row.batchNo||'待核实'} / {row.expiryDate?.slice(0,10)||'待核实'}</td>
          <td className="p-2">{row.scannedQuantity} {row.unit}</td><td>{statusLabels[row.status]||row.status}</td></tr>)}</tbody></table>}
      <div className="flex gap-3"><Button variant="outline" disabled={page===0} onClick={()=>setPage(value=>value-1)}>明细上一页</Button>
        <Button variant="outline" disabled={(page+1)*20>=data.totalItems} onClick={()=>setPage(value=>value+1)}>明细下一页</Button></div>
    </>}
    </section>
    </DialogContent>
  </Dialog>;
}
