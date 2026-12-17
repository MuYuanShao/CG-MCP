import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listSupplierDrugHospitals, type SupplierDrugHospital as Hospital } from '../../services/suppliers';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import DrugRemoteManagement from '../DrugRemoteManagement';
import DrugMasterLinkSettings from './DrugMasterLinkSettings';
export default function SupplierDrugCatalogs({supplier,permissions,ownerKey,onClose}:{supplier:{id:number;name:string};permissions:string[];ownerKey:string;onClose:()=>void}) {
  const [selected,setSelected]=useState<Hospital|null>(null);
  const query=useQuery({queryKey:['supplier-drug-hospitals',supplier.id,ownerKey],queryFn:()=>listSupplierDrugHospitals(supplier.id)});
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto">
    <DialogHeader><DialogTitle>{supplier.name}的医院药品目录</DialogTitle><DialogDescription>每家医院分别维护目录和对应关系；选择医院不会改变账号授权。</DialogDescription></DialogHeader>
    {query.isPending&&<p>正在加载合作医院…</p>}
    {query.isError&&<div role="alert"><p>{query.error.message}</p><Button onClick={()=>void query.refetch()}>重试加载医院</Button></div>}
    {query.isSuccess&&query.data.length===0&&<p>尚未维护合作医院，请先维护供应商的授权医院。</p>}
    <div className="flex flex-wrap gap-2">{query.data?.map(h=><Button key={h.hospitalId} variant={selected?.hospitalId===h.hospitalId?'default':'outline'} onClick={()=>setSelected(h)}>{h.hospitalName}</Button>)}</div>
    {selected&&<section key={selected.hospitalId} className="space-y-4"><p>{selected.hospitalName}（{selected.hospitalCode}）</p>
      {selected.instanceId&&Boolean(selected.canRead)?<DrugRemoteManagement permissions={permissions} ownerKey={ownerKey} initialInstance={selected.instanceId} allowedInstances={[selected.instanceId]}/>:<p>当前账号尚未获得该医院、该供应商的药品访问授权。合作医院关系本身不代表药品授权。</p>}
      {permissions.includes('integration:manage')&&selected.instanceId&&<DrugMasterLinkSettings instance={selected.instanceId} localSupplierId={supplier.id}/>}
      {!selected.instanceId&&<p>该医院尚未关联SPD-Z药品接入实例，请在药品接入管理中配置。</p>}
    </section>}
  </DialogContent></Dialog>;
}
