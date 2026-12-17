import { useQuery } from '@tanstack/react-query';
import { getDrugMetadata } from '../../services/drugRemote';
import { drugFieldLabels } from '../../services/drugCatalogFields';
import type { SubmissionDraft } from '../../services/drugSubmissions';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import {fieldInputConstraints} from '../../services/drugFieldContract';
const primary=new Set(['genericName','tradeName','specification','manufacturer','dosageForm','approvalNo','productCategory','purchasePrice']);
const dictionaryType:Record<string,string>={purchaseCategory:'PURCHASE_CATEGORY',purchaseUnit:'PURCHASE_UNIT',listingStatus:'LISTING_STATUS',insuranceCategory:'INSURANCE_CATEGORY',consistencyEvaluation:'CONSISTENCY_EVALUATION',storageCondition:'STORAGE_CONDITION',prescriptionType:'PRESCRIPTION_TYPE',minDosageUnit:'MIN_UNIT',packagingMaterial:'PACKAGING_MATERIAL'};
export default function DrugDraftFields({instance,ownerKey,value,onChange}:{instance:string;ownerKey:string;value:Partial<SubmissionDraft>;onChange:(value:Partial<SubmissionDraft>)=>void}) {
  const schema=useQuery({queryKey:['drug-draft-schema',instance,ownerKey],queryFn:({signal})=>getDrugMetadata(instance,signal),staleTime:0});
  return <details className="col-span-full rounded border p-3"><summary>更多药品目录字段</summary>
    <p className="my-3 text-sm text-slate-500">字段和字典由院方提供。此入口新增非医保药品，提交后仍需院方审批。</p>
    {schema.isPending&&<p>正在加载完整字段…</p>}
    {schema.isError&&<div role="alert"><p>{schema.error.message}</p><Button type="button" onClick={()=>void schema.refetch()}>重试加载字段</Button></div>}
    <div className="grid gap-3 sm:grid-cols-2">{schema.data?.draftFields?.filter(f=>!primary.has(f.name)).map(f=>{
      const name=f.name as keyof SubmissionDraft;const current=Object.prototype.hasOwnProperty.call(value,name)?value[name]:f.defaultValue;
      const change=(next:unknown)=>onChange({...value,[name]:next});
      const choices=f.values??schema.data.dictionaries?.[f.dictionaryType??dictionaryType[f.name]??''];
      return <label key={f.name} className="space-y-1 text-sm"><span>{drugFieldLabels[f.name]??f.name}</span>
        {f.name==='insuranceCategory'?<Input readOnly value="非医保"/>:
        choices?<select aria-label={drugFieldLabels[f.name]??f.name} required={f.required} className="w-full rounded border p-2" value={current==null?'':String(current)} onChange={e=>change(e.target.value||null)}>{f.nullable!==false&&<option value="">未维护</option>}{choices.map(c=><option key={c} value={c}>{c}</option>)}</select>:
        f.type==='Boolean'?<select aria-label={drugFieldLabels[f.name]??f.name} required={f.required} className="w-full rounded border p-2" value={current==null?'':String(current)} onChange={e=>change(e.target.value===''?null:e.target.value==='true')}>{f.nullable!==false&&<option value="">未维护</option>}<option value="true">是</option><option value="false">否</option></select>:
        <Input aria-label={drugFieldLabels[f.name]??f.name} {...fieldInputConstraints(f)} type={f.type==='LocalDate'?'date':['Integer','BigDecimal'].includes(f.type)?'number':'text'} value={current==null?'':String(current)} onChange={e=>change(e.target.value===''?undefined:f.type==='Integer'?e.target.valueAsNumber:e.target.value)}/>}</label>;
    })}</div>
  </details>;
}
