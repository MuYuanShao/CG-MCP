import { useMutation, useQueryClient } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import { createRequestId } from '../../lib/requestId';
import type { DrugIdentifier } from '../../services/drugCatalogFields';
import { useFeedback } from '../AppFeedback';
import { Button } from '../ui/button';

type State = { required:boolean; detailsConfirmed:boolean; supplyConfirmed:boolean };
type Action = 'DETAILS'|'SUPPLY';

export default function SupplierDrugConfirmation({instance,id,ownerKey,status,onConfirmed}:{
 instance:string;id:DrugIdentifier;ownerKey:string;status:'DETAILS_PENDING'|'SUPPLY_PENDING';onConfirmed:()=>void;
}){
 const path=`/spd-instances/${encodeURIComponent(instance)}/drugs/${id}/supplier-confirmation`;
 const client=useQueryClient();
 const {confirm,notify}=useFeedback();
 const action:Action=status==='DETAILS_PENDING'?'DETAILS':'SUPPLY';
 const save=useMutation({mutationFn:async()=>(await requestJson<State>(path,{
  method:'POST',headers:{'Idempotency-Key':createRequestId()},body:JSON.stringify({action}),
 })).data,onSuccess:()=>{
  void client.invalidateQueries({queryKey:['drug-admission',ownerKey,instance,id]});
  onConfirmed();
  notify.success(action==='DETAILS'?'药品资料已确认':'供货已确认');
 }});
 return <span className="inline-flex items-center gap-2">
  <Button type="button" variant="outline" disabled={save.isPending} onClick={async()=>{
   if(action==='SUPPLY'&&!await confirm({title:'确认同意供货',description:'确认后，院方可以继续核验该品规的采购资格。',confirmText:'同意供货'}))return;
   save.mutate();
  }}>{action==='DETAILS'?'确认药品资料':'确认同意供货'}</Button>
  {save.isError&&<span role="alert" className="text-sm text-destructive">{save.error.message}</span>}
 </span>;
}
