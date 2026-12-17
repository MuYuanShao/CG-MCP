import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import { cooperationTargets } from '../../services/masterData';
import { Button } from '../ui/button';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '../ui/dialog';

export default function SupplierRelations({supplier,kind,ownerKey,onClose,onApply}:{
  supplier:{id:number;name:string};kind:'members'|'partners';ownerKey:string;onClose:()=>void;onApply?:(id:number)=>void;
}){
  const members=kind==='members';
  const [selected,setSelected]=useState<number>();
  const list=useQuery({queryKey:['supplier-relations',ownerKey,supplier.id,kind],queryFn:async()=>
    (await requestJson<{id?:number;name:string;username?:string}[]>('/master-data/suppliers/'+supplier.id+'/'+kind)).data});
  const targets=useQuery({queryKey:['cooperation-targets',ownerKey,supplier.id],queryFn:()=>cooperationTargets(supplier.id),enabled:!!onApply});
  const established=new Set(list.data?.map(row=>row.id));
  const options=targets.data?.filter(h=>!established.has(h.hospitalId)&&!h.cooperating);
  return <Dialog open onOpenChange={open=>{if(!open)onClose()}}><DialogContent><DialogHeader>
    <DialogTitle>{members?'所属用户':'合作医院'} · {supplier.name}</DialogTitle>
    <DialogDescription>{members?'姓名 · 用户名':'已勾选的医院已建立合作关系。新增合作须提交院方审核。'}</DialogDescription>
  </DialogHeader><div className="max-h-[55vh] overflow-auto space-y-2">
    {list.isPending&&<p>正在加载…</p>}{list.isError&&<p role="alert">{list.error.message}</p>}
    {list.data?.map(row=>members?<div key={row.username}>{row.name} · {row.username}</div>:
      <label key={row.id} className="block"><input type="checkbox" checked disabled/> {row.name}</label>)}
    {list.isSuccess&&!list.data.length&&<p>{members?'暂无关联用户':'暂无已合作医院'}</p>}
    {onApply&&list.isSuccess&&options?.map(h=><label key={h.hospitalId} className="block"><input type="checkbox" checked={selected===h.hospitalId} onChange={e=>setSelected(e.target.checked?h.hospitalId:undefined)}/> {h.hospitalName}</label>)}
    {onApply&&targets.isError&&<p role="alert">{targets.error.message}</p>}
  </div><div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>关闭</Button>
    {onApply&&<Button disabled={!selected} onClick={()=>{if(selected)onApply(selected)}}>申请合作</Button>}
  </div></DialogContent></Dialog>
}
