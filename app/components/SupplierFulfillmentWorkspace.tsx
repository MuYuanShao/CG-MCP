import { useState, type ReactNode } from 'react';
import { DrugHospitalWorkspace } from './ProcurementWorkspace';
import { Button } from './ui/button';
export default function SupplierFulfillmentWorkspace({kind,permissions,ownerKey,legacy,initialInstance}:{kind:'inventory'|'returns';permissions:string[];ownerKey:string;legacy:ReactNode;initialInstance?:string}) {
 const drug=permissions.includes('drugs:read');
 const product=kind==='inventory'?permissions.includes('inventory:view'):permissions.some(value=>value.startsWith('refunds:'));
 const [source,setSource]=useState(drug?'drugs':'products');
 return <><div className="flex gap-3 px-6 pt-6" aria-label="业务数据选择">
   {drug&&<Button variant={source==='drugs'?'default':'outline'} onClick={()=>setSource('drugs')}>{kind==='inventory'?'药品库存':'药品退货'}</Button>}
   {product&&<Button variant={source==='products'?'default':'outline'} onClick={()=>setSource('products')}>{kind==='inventory'?'商品库存':'商品退货'}</Button>}
  </div>{source==='drugs'&&drug?<DrugHospitalWorkspace mode={kind} ownerKey={ownerKey} permissions={permissions} initialInstance={initialInstance} />
   :product?legacy:<p className="p-6" role="alert">当前账号没有此业务访问权限。</p>}</>;
}
