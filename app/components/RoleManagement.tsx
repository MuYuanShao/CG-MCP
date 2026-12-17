import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { requestJson } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { useFeedback } from './AppFeedback';

type Role = { id:string;name:string;protectedRole:boolean|number;userCount:number };
type Permission = { code:string;name:string };
type Catalog = { roles:Role[];grants:{roleId:string;code:string}[];permissions:Permission[] };
const groupNames:Record<string,string>={users:'用户与角色',integration:'系统对接',drugs:'药品',hospitals:'医院',
 suppliers:'供应商',products:'商品',licenses:'证照',purchaseOrders:'采购订单',inventory:'库存'};

export default function RoleManagement({ownerKey,canManage}:{ownerKey:string;canManage:boolean}){
 const client=useQueryClient();
 const {notify,confirm}=useFeedback();
 const [search,setSearch]=useState(''),[keyword,setKeyword]=useState('');
 const [open,setOpen]=useState(false),[role,setRole]=useState<Role>(),[name,setName]=useState('');
 const [selected,setSelected]=useState<string[]>([]);
 const key=['roles',ownerKey];
 const query=useQuery({queryKey:key,enabled:canManage,queryFn:async({signal})=>
  (await requestJson<Catalog>('/roles',{signal})).data});
 const refresh=()=>{void client.invalidateQueries({queryKey:key});void client.invalidateQueries({queryKey:['assignable-user-roles']});};
 const save=useMutation({mutationFn:()=>requestJson(role?`/roles/${role.id}`:'/roles',{
  method:role?'PUT':'POST',body:JSON.stringify({name:name.trim(),permissions:selected}),
 }),onSuccess:()=>{notify.success('角色已保存');setOpen(false);refresh();}});
 const remove=useMutation({mutationFn:(id:string)=>requestJson(`/roles/${id}`,{method:'DELETE'}),onSuccess:()=>{notify.success('角色已删除');refresh();}});
 const groups=new Map<string,Permission[]>();
 for(const perm of query.data?.permissions??[]){
  const group=perm.code.split(':')[0]!;
  const items=groups.get(group)??[];
  items.push(perm);
  groups.set(group,items);
 }
 const grants=(id:string)=>query.data?.grants.filter(grant=>grant.roleId===id).map(grant=>grant.code)??[];
 const rows=query.data?.roles.filter(item=>item.name.includes(keyword))??[];
 function edit(item?:Role){
  save.reset();setRole(item);setName(item?.name??'');setSelected(item?grants(item.id):[]);setOpen(true);
 }
 function toggle(codes:string[],checked:boolean){
  setSelected(previous=>checked?[...new Set([...previous,...codes])]:previous.filter(code=>!codes.includes(code)));
 }
 if(!canManage)return <p className="p-6">无角色管理权限。</p>;
 return <section className="space-y-4 p-6">
  <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-background p-4"
   onSubmit={event=>{event.preventDefault();setKeyword(search.trim());}}>
   <label className="block space-y-1 text-sm">角色名称<Input value={search} onChange={event=>setSearch(event.target.value)}/></label>
   <Button type="submit"><Search className="size-4"/>查询</Button>
   <Button type="button" variant="outline" onClick={()=>{setSearch('');setKeyword('');}}>重置</Button>
  </form>
  <div className="flex items-center justify-between gap-2">
   <p className="text-sm text-muted-foreground">共 {rows.length} 个角色</p>
   <Button disabled={!query.isSuccess} onClick={()=>edit()}><Plus className="size-4"/>新增角色</Button>
  </div>
  {query.isPending&&<p role="status">正在读取角色…</p>}
  {query.isError&&<p role="alert">{query.error.message}<Button variant="outline" onClick={()=>void query.refetch()}>重试</Button></p>}
  {remove.isError&&<p role="alert">{remove.error.message}</p>}
  {query.isSuccess&&<div className="overflow-auto rounded-lg border border-border bg-background">
   <table className="w-full text-sm"><thead className="bg-muted/30"><tr>{['角色名称','已分配权限','使用人数','操作'].map(title=>
    <th className="p-3 text-left" key={title}>{title}</th>
   )}</tr></thead><tbody>{rows.map(item=><tr className="border-t" key={item.id}>
    <td className="p-3">{item.name}</td><td className="p-3">{grants(item.id).length}</td><td className="p-3">{item.userCount}</td>
    <td className="space-x-2 p-3">
     <Button variant="outline" onClick={()=>edit(item)}>{item.protectedRole?'查看权限':'编辑角色'}</Button>
     {!item.protectedRole&&<Button variant="outline" disabled={remove.isPending||item.userCount>0} onClick={async()=>{
      if(await confirm({title:'删除角色',description:`确认删除未分配给用户的角色「${item.name}」？`,confirmText:'删除角色'}))remove.mutate(item.id);
     }}>删除</Button>}
    </td>
   </tr>)}</tbody></table>{!rows.length&&<p className="p-4">暂无符合条件的角色。</p>}
  </div>}
  <Dialog open={open} onOpenChange={value=>{if(!save.isPending)setOpen(value);}}>
   <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader><DialogTitle>{role?.protectedRole?'查看权限':role?'编辑角色':'新增角色'}</DialogTitle>
     <DialogDescription>填写角色名称并选择该角色可以执行的业务操作。</DialogDescription></DialogHeader>
    <form className="space-y-4" onSubmit={event=>{event.preventDefault();if(!role?.protectedRole&&name.trim()&&!save.isPending)save.mutate();}}>
     <fieldset disabled={save.isPending||!!role?.protectedRole} className="space-y-4">
      <label className="block space-y-1 text-sm">角色名称<Input required maxLength={100} value={name} onChange={event=>setName(event.target.value)}/></label>
      <div className="space-y-2"><h3 className="font-medium">功能权限</h3>
       {[...groups].map(([module,items])=><fieldset className="rounded border p-3" key={module}>
        <legend className="px-1 text-sm">{groupNames[module]??module}</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={items.every(item=>selected.includes(item.code))}
         onChange={event=>toggle(items.map(item=>item.code),event.target.checked)}/>全选本模块</label>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
         {items.map(item=><label className="flex items-center gap-2 text-sm" key={item.code}>
          <input type="checkbox" checked={selected.includes(item.code)} onChange={event=>toggle([item.code],event.target.checked)}/>
          <span>{item.name} <span className="text-muted-foreground">({item.code})</span></span>
         </label>)}
        </div>
       </fieldset>)}
      </div>
     </fieldset>
     {save.isError&&<p role="alert" className="text-destructive">{save.error.message}</p>}
     <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={save.isPending} onClick={()=>setOpen(false)}>{role?.protectedRole?'关闭':'取消'}</Button>
      {!role?.protectedRole&&<Button type="submit" disabled={!name.trim()||save.isPending}>确认保存</Button>}
     </div>
    </form>
   </DialogContent>
  </Dialog>
 </section>;
}
