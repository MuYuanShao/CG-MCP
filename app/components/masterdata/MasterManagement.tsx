import HospitalEnumSelect from './HospitalEnumSelect';
import { hospitalLevels } from './hospitalOptions';
import { requestJson } from '../../lib/api';
import { deleteSuppliers } from '../../services/suppliers';
import SupplierRelations from './SupplierRelations';
import { useMemo,useState } from 'react';
import { useQuery,useMutation,useQueryClient } from '@tanstack/react-query';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '../ui/dialog';
import { useFeedback } from '../AppFeedback';
import { listHospitals,createHospital,updateHospital,type HospitalItem,type HospitalPayload } from '../../services/hospitals';
import { listSuppliers,createSupplier,updateSupplier,type SupplierItem,type SupplierPayload } from '../../services/suppliers';
import { hospitalSuppliers,verificationLabels,type MasterIdentity } from '../../services/masterData';
import MasterIdentityFields from './MasterIdentityFields';
import CooperationDialog from './CooperationDialog';
import SupplierIdentityChangeDialog from './SupplierIdentityChangeDialog';
import { displayInstitutionCode, institutionValidationError, normalizeInstitutionCode, officialInstitutionCode } from '../../lib/institutionIdentity';

type Row=HospitalItem|SupplierItem;
type Form={id?:number;code:string;name:string;level:string;category:string;city:string;contact:string;phone:string;status:'active'|'inactive';identity:MasterIdentity;identityLocked?:boolean};
const emptyForm=(hospital:boolean):Form=>({code:'',name:'',level:'',category:'',city:'',contact:'',phone:'',status:'active',identity:{revision:0,verificationStatus:'UNVERIFIED',testInstitution:false}});
// 医院和供应商沿用同一目录式布局；合作关系与官方身份分别展示。
export default function MasterManagement({kind,permissions,ownerKey}:{kind:'hospital'|'supplier';permissions:string[];ownerKey:string}){
 const hospital=kind==='hospital',label=hospital?'医院':'供应商',admin=permissions.includes('integration:manage');
 const canSubmitCooperation=permissions.includes('drugs:read')&&permissions.includes('drugs:submit');
 const {notify,confirm}=useFeedback(),client=useQueryClient();const key=[hospital?'hospitals':'suppliers',ownerKey,'master'];
 const query=useQuery({queryKey:key,queryFn:async():Promise<Row[]>=>hospital?(await listHospitals()).records:(await listSuppliers()).records});
 const [filter,setFilter]=useState({keyword:'',official:'',city:'',status:''}),[applied,setApplied]=useState(filter),[page,setPage]=useState(1),[selected,setSelected]=useState<number[]>([]);
 const [userSupplier,setUserSupplier]=useState<{id:number;name:string}|null>(null);
 const [partners,setPartners]=useState<{id:number;name:string}|null>(null);
 const [initialHospital,setInitialHospital]=useState<number>();
 const [identityChange,setIdentityChange]=useState<{id:number;name:string}|null>(null);
 const [form,setForm]=useState<Form|null>(null),[readOnly,setReadOnly]=useState(false),[cooperation,setCooperation]=useState<{id:number;name:string}|null>(null),[cooperatingHospital,setCooperatingHospital]=useState<Row|null>(null);
 const [relations,setRelations]=useState({hospitalCount:'',userCount:''});
 const rows=useMemo(()=>query.data?.filter(r=>(!applied.keyword||`${displayInstitutionCode(kind,r)} ${r.name}`.toLowerCase().includes(applied.keyword.toLowerCase()))&&(!applied.official||(hospital?r.identity?.insuranceCode:r.identity?.creditCode)?.includes(applied.official.toUpperCase()))&&(!applied.city||(r.city??'').includes(applied.city))&&(!applied.status||r.status===applied.status)
   &&(hospital||(['hospitalCount','userCount'] as const).every(key=>{
     const choice=relations[key], count=(r as SupplierItem)[key];
     return !choice||(count!=null&&(choice==='yes'?count>0:count===0));
   })))??[],[query.data,applied,hospital,relations]);
 const current=rows.slice((page-1)*20,page*20),pages=Math.max(1,Math.ceil(rows.length/20));
 const cooperating=useQuery({queryKey:['hospital-suppliers',ownerKey,cooperatingHospital?.id],queryFn:()=>hospitalSuppliers(cooperatingHospital!.id),enabled:!!cooperatingHospital});
 const save=useMutation({mutationFn:async(value:Form)=>{const error=institutionValidationError(kind,value);if(error)throw new Error(error);const identity={...value.identity,creditCode:normalizeInstitutionCode(value.identity.creditCode),...(hospital?{insuranceCode:normalizeInstitutionCode(value.identity.insuranceCode)}:{})};const common={code:value.id?value.code:value.identity.testInstitution?value.code.trim():officialInstitutionCode(kind,identity),name:value.name.trim(),city:value.city.trim(),contact:value.contact.trim(),phone:value.phone.trim(),status:value.status,identity};if(hospital){const body:HospitalPayload={...common,level:value.level.trim()};return value.id?updateHospital(value.id,body):createHospital(body);}const body:SupplierPayload={...common,category:value.category.trim()};return value.id?updateSupplier(value.id,body):createSupplier(body);},onSuccess:()=>{notify.success(`${label}资料已保存`);setForm(null);setSelected([]);void client.invalidateQueries({queryKey:[hospital?'hospitals':'suppliers']});},onError:e=>notify.error(e.message)});
 const open=(r:Row,read:boolean)=>{setReadOnly(read);setForm({...emptyForm(hospital),...r,code:r.code??'',name:r.name??'',city:r.city??'',contact:r.contact??'',phone:r.phone??'',level:'level' in r?r.level??'':'',category:'category' in r?r.category??'':'',identity:r.identity??{revision:0,verificationStatus:'UNVERIFIED'}});};
 const exportSelected=()=>{const values=rows.filter(r=>selected.includes(r.id));if(!values.length)return;const cells=(v:unknown)=>`"${String(v??'').replace(/"/g,'""').replace(/^[=+@-]/,"'$&")}"`;const csv=[['机构编码',`${label}名称`,'编码类型',...(hospital?['核验状态']:[]),'城市','状态'],...values.map(r=>[displayInstitutionCode(kind,r),r.name,r.identity?.testInstitution?'测试机构编号':hospital?'医保机构编码':'统一社会信用代码',...(hospital?[verificationLabels[r.identity?.verificationStatus??'UNVERIFIED']]:[]),r.city,r.status==='active'?'启用':'停用'])].map(line=>line.map(cells).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`${label}主档.csv`;a.click();URL.revokeObjectURL(url);notify.success(`已导出${values.length}条${label}资料`);};
 async function removeSupplier(row:Row){
  if(!await confirm({title:'删除供应商',description:'确认删除“'+row.name+'”？有关联用户或医院的供应商不能删除。',confirmText:'确认删除',destructive:true}))return;
  try{await deleteSuppliers([row.id]);setSelected([]);setPage(1);await client.invalidateQueries({queryKey:['suppliers']});notify.success('供应商已删除')}catch(e){notify.error(e instanceof Error?e.message:'删除失败')}
 }
 function exportProfiles(){
  const data=rows.filter(r=>!selected.length||selected.includes(r.id)).map(r=>({name:r.name,code:r.identity?.testInstitution?r.code:undefined,identity:{...r.identity,revision:0},category:'category' in r?r.category:'',city:r.city,contact:r.contact,phone:r.phone,status:r.status}));
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='供应商基础资料.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function importProfiles(file:File){
  try{
   const data=JSON.parse(await file.text());
   if(!Array.isArray(data)||!data.length||data.length>200)throw Error('请导入含 1 至 200 条供应商资料的 JSON 数组');
   const profiles=data.map(row=>{
    if(row.identity)return row;
    return {name:row.name,status:'active',identity:{creditCode:row.code,legalPerson:row.person,address:row.address,businessScope:row.scope,deliveryRegion:row.region,revision:0},contact:row.contact,phone:row.phone};
   });
   await requestJson('/master-data/suppliers/import',{method:'POST',body:JSON.stringify(profiles)});
   await client.invalidateQueries({queryKey:['suppliers']});notify.success('供应商资料已导入');
  }catch(e){notify.error(e instanceof Error?e.message:'导入失败')}
 }
 return <div className="space-y-4">{hospital?<><div><h1 className="text-xl font-medium">{label}管理</h1><p className="text-sm text-muted-foreground">{hospital?'正式医院以医保机构编码唯一识别；测试机构单独标记。':'正式供应商以统一社会信用代码唯一识别，各医院合作及采购准入分别生效。'}</p></div>
 <div className="border rounded-lg p-4 grid grid-cols-4 gap-3"><label>名称或机构编码<Input aria-label="名称或机构编码" value={filter.keyword} onChange={e=>setFilter({...filter,keyword:e.target.value})}/></label><label>{hospital?'医保机构编码':'统一社会信用代码'}<Input aria-label="官方编码筛选" value={filter.official} onChange={e=>setFilter({...filter,official:e.target.value})}/></label><label>城市<Input aria-label="城市筛选" value={filter.city} onChange={e=>setFilter({...filter,city:e.target.value})}/></label><label>状态<select aria-label="状态筛选" className="block border rounded p-2 w-full" value={filter.status} onChange={e=>setFilter({...filter,status:e.target.value})}><option value="">全部</option><option value="active">启用</option><option value="inactive">停用</option></select></label></div>
 <div className="flex gap-2"><Button onClick={()=>{setApplied(filter);setPage(1);setSelected([]);}}>查询</Button><Button variant="outline" onClick={()=>{const v={keyword:'',official:'',city:'',status:''};setFilter(v);setApplied(v);setPage(1);setSelected([]);}}>重置</Button><Button variant="outline" disabled={!admin} title={admin?undefined:'主档由MCP管理员新增'} onClick={()=>{setReadOnly(false);setForm(emptyForm(hospital));}}>新增{label}</Button>{!hospital&&<>{admin&&<label className="cursor-pointer rounded border px-3 py-2">导入资料<input className="sr-only" type="file" accept=".json" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void importProfiles(file)}}/></label>}<Button variant="outline" onClick={exportProfiles}>导出资料</Button></>}<Button variant="outline" disabled={!selected.length||query.isError||query.isPending} onClick={exportSelected}>批量导出</Button><Button variant="outline" onClick={()=>{setSelected([]);void query.refetch();}}>刷新</Button></div>
 {!admin&&<p className="text-sm text-muted-foreground">主档由MCP管理员新增和维护；供应商请在本企业的“合作医院”中申请建立医院合作关系。</p>}
 {query.isPending&&<p>正在加载{label}…</p>}{query.isError&&<p role="alert">{query.error.message}<Button variant="outline" onClick={()=>void query.refetch()}>重试</Button></p>}
 {!query.isPending&&!query.isError&&<><div className="border rounded-lg overflow-x-auto"><table className="w-full text-sm whitespace-nowrap"><thead className="bg-muted/30"><tr><th className="p-3"><input type="checkbox" aria-label="选择本页" checked={!!current.length&&current.every(r=>selected.includes(r.id))} onChange={e=>setSelected(e.target.checked?[...new Set([...selected,...current.map(r=>r.id)])]:selected.filter(id=>!current.some(r=>r.id===id)))}/></th>{['机构编码',`${label}名称`,'核验状态',hospital?'等级':'分类','城市','联系人','状态','操作'].map(t=><th className="p-3 text-left" key={t}>{t}</th>)}</tr></thead><tbody>{current.map(r=><tr key={r.id} className="border-t"><td className="p-3"><input type="checkbox" aria-label={`选择${r.name}`} checked={selected.includes(r.id)} onChange={e=>setSelected(e.target.checked?[...selected,r.id]:selected.filter(id=>id!==r.id))}/></td><td className="p-3">{displayInstitutionCode(kind,r)}</td><td className="p-3">{r.name}{r.identity?.testInstitution&&<span className="ml-2 text-amber-700">测试机构</span>}</td><td className="p-3">{verificationLabels[r.identity?.verificationStatus??'UNVERIFIED']}</td><td className="p-3">{'level' in r?r.level:r.category}</td><td className="p-3">{r.city}</td><td className="p-3">{r.contact}</td><td className="p-3">{r.status==='active'?'启用':'停用'}</td><td className="p-3 space-x-2">{admin&&<Button variant="outline" onClick={()=>open(r,false)}>编辑</Button>}<Button variant="outline" onClick={()=>open(r,true)}>详情</Button><Button variant="outline" onClick={()=>setCooperatingHospital(r)}>合作供应商</Button></td></tr>)}</tbody></table>{rows.length===0&&<p className="p-6 text-center">暂无符合条件的{label}资料。</p>}</div><div className="flex justify-between items-center"><span>共{rows.length}条，已选{selected.length}条</span><div className="flex gap-2"><Button variant="outline" disabled={page<=1} onClick={()=>setPage(page-1)}>上一页</Button><span>{page}/{pages}</span><Button variant="outline" disabled={page>=pages} onClick={()=>setPage(page+1)}>下一页</Button></div></div></>}
</>:<>
  <h1 className="text-xl font-medium">供应商管理</h1>
  <section className="flex flex-wrap items-center gap-3 rounded-lg border bg-background p-4">
    <Input className="max-w-sm" aria-label="搜索供应商" placeholder="供应商名称或统一社会信用代码" value={applied.keyword} onChange={e=>{setApplied({...applied,keyword:e.target.value});setPage(1)}}/>

    <Button variant="outline" onClick={()=>{setApplied({...applied,keyword:'',status:''});setRelations({hospitalCount:'',userCount:''});setPage(1)}}>重置</Button>
    <div className="flex w-full flex-wrap gap-x-6 gap-y-3 border-t pt-3">
      {([
        ['status','供应商状态',[['active','启用'],['inactive','停用']]],
        ['hospitalCount','合作医院',[['yes','已合作'],['no','未合作']]],
        ['userCount','所属用户',[['yes','已关联用户'],['no','未关联用户']]],
      ] as const).map(([key,label,options])=>{
        const value=key==='status'?applied.status:relations[key];
        return <label key={key} className="flex items-center gap-2 text-sm">
          <span>{label}</span>
          <select className="rounded border bg-background p-2" value={value} onChange={e=>{
            const next=e.target.value;
            if(key==='status')setApplied({...applied,status:next});
            else setRelations({...relations,[key]:next});
            setPage(1);
          }}>
            <option value="">全部</option>
            {options.map(([code,text])=><option key={code} value={code}>{text}</option>)}
          </select>
        </label>;
      })}
    </div>
  </section>
  <section className="space-y-4 rounded-lg border bg-background p-4">
    <div className="flex flex-wrap items-center gap-2"><h2 className="mr-auto font-semibold">供应商目录</h2>
      {admin&&<label className="cursor-pointer rounded border px-3 py-2">导入资料<input className="sr-only" type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void importProfiles(f)}}/></label>}
      <Button variant="outline" onClick={exportProfiles}>导出资料</Button>
      <Button disabled={!admin} onClick={()=>{setReadOnly(false);setForm(emptyForm(false))}}>新增供应商</Button>
    </div>
    {query.isPending?<p>正在加载供应商…</p>:query.isError?<p role="alert">{query.error.message} <Button onClick={()=>void query.refetch()}>重试</Button></p>:
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted/30"><tr>
        {['供应商名称','统一社会信用代码','所属用户','合作医院','操作'].map(t=><th className="p-3" key={t}>{t}</th>)}
      </tr></thead><tbody>{(current as SupplierItem[]).map(r=><tr key={r.id} className="border-t">
        <td className="p-3">{r.name}</td><td className="p-3">{displayInstitutionCode('supplier',r)}</td>
        <td className="p-3"><Button variant="outline" aria-label={r.name+'所属用户'} onClick={()=>setUserSupplier(r)}>{r.userCount==null?'查看人数':r.userCount+' 人'}</Button></td>
        <td className="p-3"><Button variant="outline" aria-label={r.name+'合作医院'} onClick={()=>setPartners(r)}>{r.hospitalCount==null?'查看医院':r.hospitalCount+' 家'}</Button></td>
        <td className="p-3"><div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={()=>open(r,true)}>详情</Button>
          {canSubmitCooperation&&<Button variant="outline" onClick={()=>{setInitialHospital(undefined);setCooperation(r);}}>绑定医院</Button>}
          {admin&&<Button variant="outline" onClick={()=>open(r,false)}>编辑</Button>}
          {r.identityLocked&&<Button variant="outline" onClick={()=>setIdentityChange(r)}>身份变更</Button>}
          {admin&&permissions.includes('suppliers:delete')&&<Button variant="outline" onClick={()=>void removeSupplier(r)}>删除</Button>}
        </div></td></tr>)}</tbody></table>{!rows.length&&<p className="p-4">暂无符合条件的供应商资料。</p>}</div>}
    <div className="flex items-center justify-between"><span>共 {rows.length} 家供应商</span>{pages>1&&<div className="space-x-2"><Button disabled={page<=1} onClick={()=>setPage(page-1)}>上一页</Button><span>{page}/{pages}</span><Button disabled={page>=pages} onClick={()=>setPage(page+1)}>下一页</Button></div>}</div>
  </section></>}
 {form&&<Dialog open onOpenChange={open=>{if(!open&&!save.isPending)setForm(null);}}><DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{readOnly?'查看':form.id?'编辑':'新增'}{label}</DialogTitle><DialogDescription>正式机构按官方机构编码建档并去重，测试例外须明确标记；机构资料由 MCP 管理员维护。</DialogDescription></DialogHeader><fieldset disabled={readOnly||save.isPending} className="grid grid-cols-2 gap-3">{([['name',`${label}名称`],[hospital?'level':'category',hospital?'医院等级':'供应商分类'],['city','所在城市'],['contact','联系人'],['phone','联系电话']] as const).filter(([k])=>hospital||k==='name'||(form.id&&(!readOnly||!['contact','phone'].includes(k)))).map(([k,t])=><label key={k}>{t}{k==='level'?<HospitalEnumSelect label={t} value={form.level} options={hospitalLevels} onChange={level=>setForm({...form,level})}/>:<Input aria-label={t} value={form[k]} disabled={!hospital&&k==='name'&&form.identityLocked} maxLength={k==='name'?200:k==='city'||k==='category'?80:k==='phone'?20:50} onChange={e=>setForm({...form,[k]:e.target.value})}/>}</label>)}{(hospital||form.id)&&<label>状态<select aria-label="资料状态" className="block border rounded p-2 w-full" value={form.status} onChange={e=>setForm({...form,status:e.target.value as Form['status']})}><option value="active">启用</option><option value="inactive">停用</option></select></label>}{form.identity.testInstitution&&<label>测试机构编号<Input aria-label="测试机构编号" placeholder="留空自动生成" value={form.code} disabled={!!form.id} maxLength={50} onChange={e=>setForm({...form,code:e.target.value})}/></label>}</fieldset>{!hospital&&form.identityLocked&&<p className="text-sm">已有合作的企业名称及法定代表人请使用“企业身份变更”逐院审批；信用代码变化请新建企业。</p>}<MasterIdentityFields identityLocked={form.identityLocked} kind={kind} value={form.identity} disabled={readOnly||save.isPending} onChange={identity=>setForm({...form,identity})}/> {!readOnly&&institutionValidationError(kind,form)&&<p role="alert" className="text-sm text-destructive">{institutionValidationError(kind,form)}</p>}{!readOnly&&<Button disabled={save.isPending||!form.name.trim()} onClick={()=>save.mutate(form)}>{save.isPending?'保存中…':'保存资料'}</Button>}</DialogContent></Dialog>}
 {identityChange&&<SupplierIdentityChangeDialog supplier={identityChange} ownerKey={ownerKey} onClose={()=>setIdentityChange(null)}/>}
 {cooperation&&<CooperationDialog initialHospital={initialHospital} delegated={admin} supplier={cooperation} ownerKey={ownerKey} canSubmit={canSubmitCooperation} onClose={()=>setCooperation(null)}/>}
 {userSupplier&&<SupplierRelations supplier={userSupplier} kind="members" ownerKey={ownerKey} onClose={()=>setUserSupplier(null)}/>}
 {partners&&<SupplierRelations supplier={partners} kind="partners" ownerKey={ownerKey} onClose={()=>setPartners(null)} onApply={canSubmitCooperation?(id)=>{setInitialHospital(id);setCooperation(partners);setPartners(null)}:undefined}/>}
 {cooperatingHospital&&<Dialog open onOpenChange={open=>{if(!open)setCooperatingHospital(null);}}><DialogContent><DialogHeader><DialogTitle>{cooperatingHospital.name} · 合作供应商</DialogTitle><DialogDescription>仅显示已建立且当前账号可见的合作关系。</DialogDescription></DialogHeader>{cooperating.isPending&&<p>正在加载…</p>}{cooperating.isError&&<p role="alert">{cooperating.error.message}</p>}
   <div className="overflow-x-auto rounded-lg border">
     <table className="w-full text-sm" aria-label="合作供应商">
       <thead className="bg-muted/30"><tr>
         <th scope="col" className="p-3 text-left">供应商编码</th>
         <th scope="col" className="p-3 text-left">供应商名称</th>
       </tr></thead>
       <tbody>{cooperating.data?.map(s=><tr key={s.id} className="border-t">
         <td className="p-3">{displayInstitutionCode('supplier',s)}</td>
         <td className="p-3">{s.name}</td>
       </tr>)}
       {cooperating.data?.length===0&&<tr><td colSpan={2} className="p-4 text-center text-muted-foreground">暂无可见合作供应商。</td></tr>}
       </tbody>
     </table>
   </div></DialogContent></Dialog>}
 </div>;
}

