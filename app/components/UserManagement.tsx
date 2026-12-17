import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { requestJson } from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';
import { useFeedback } from './AppFeedback';

type User = {id:number;username:string;realName:string;phone:string|null;remark:string|null;email:string|null;status:number;supplierId:number|null;supplierName:string|null};
type Supplier = {id:number;name:string};
type Action = {kind:'create'} | {kind:'edit'|'password'; user:User} | {kind:'delete'; users:User[]} | {kind:'import'; data:unknown[]};
const statuses = ['停用','启用','锁定'];
export function canManageUsers(permissions:string[]) {
  return ['create','edit','delete','resetPassword'].some(action=>permissions.includes('users:'+action));
}

export default function UserManagement({ownerKey,permissions,supplierId}: {ownerKey:string;permissions:string[];supplierId?:number}) {
  const {notify}=useFeedback(), client=useQueryClient(), file=useRef<HTMLInputElement>(null);
  const [search,setSearch]=useState(''),[supplier,setSupplier]=useState('');
  const [selected,setSelected]=useState<number[]>([]),[action,setAction]=useState<Action|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const allowed=canManageUsers(permissions), can=(op:string)=>permissions.includes('users:'+op);
  const key=['users',ownerKey];
  const users=useQuery({queryKey:key,enabled:allowed,queryFn:async()=>(await requestJson<User[]>('/users')).data});
  const suppliers=useQuery({queryKey:['user-suppliers',ownerKey],enabled:allowed,queryFn:async()=>(await requestJson<Supplier[]>('/users/suppliers')).data});
  const roles=useQuery({queryKey:['assignable-user-roles',ownerKey],enabled:(action?.kind==='create'||action?.kind==='edit')&&can('assignRole'),
    queryFn:async({signal})=>(await requestJson<{id:string;name:string}[]>('/users/roles',{signal})).data});
  const visible=(users.data??[]).filter(u=>(!supplierId||u.supplierId===supplierId)&&(!supplier||String(u.supplierId)===supplier)&&[u.username,u.realName,u.phone,u.supplierName].some(v=>v?.includes(search.trim())));
  const chosen=visible.filter(u=>selected.includes(u.id));
  const editing=action?.kind==='edit'?action.user:undefined;
  function open(next:Action){setError('');setAction(next)}
  function exportUsers(){
    const records=visible.map(({username,realName,phone,email,remark,status,supplierId})=>({username,profile:{realName,phone,email,remark,status,supplierId}}));
    const url=URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='用户资料.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!action||busy)return;
    const data=new FormData(e.currentTarget),value=(k:string)=>String(data.get(k)??'').trim();
    const password=String(data.get('password')??'');
    if(action.kind==='create'&&password!==String(data.get('confirmPassword')??'')){
      setError('两次输入的密码不一致，请重新确认。');
      return;
    }
    let path='/users',method='POST',body:unknown;
    switch(action.kind){
      case 'create':
      case 'edit': {
        const profile={realName:value('realName'),phone:value('phone'),email:value('email'),remark:value('remark'),supplierId:Number(value('supplier')),status:Number(value('status'))};
        if(action.kind==='edit'){const roleId=value('roleId');path+='/'+action.user.id;method='PUT';body={...profile,...(roleId?{roleId}:{})}}
        else {
          const roleId=value('roleId');
          if(can('assignRole')&&!roleId){setError('请选择角色。');return;}
          body={username:value('username'),password,profile,...(roleId?{roleId}:{})};
        }
        break;
      }
      case 'password':path+='/'+action.user.id+'/password';method='PUT';body={password};break;
      case 'delete':method='DELETE';body={ids:action.users.map(u=>u.id)};break;
      case 'import':path+='/import';body={users:action.data.map(record=>({...record as object,password}))};break;
    }
    setBusy(true);setError('');
    try{
      await requestJson(path,{method,body:JSON.stringify(body)});
      await client.invalidateQueries({queryKey:key});setSelected([]);setAction(null);notify('操作成功');
    }catch(err){setError(err instanceof Error?err.message:'操作失败，请重试')}finally{setBusy(false)}
  }
  if(!allowed)return <p>无用户管理权限。</p>;
  const title=action?{create:'新增用户',edit:'编辑用户',password:'重置密码',delete:'删除用户',import:'导入用户'}[action.kind]:'';
  return <section className="space-y-4">
    <div className="flex flex-wrap gap-3">
      <Input className="max-w-sm" aria-label="搜索用户" placeholder="用户名、姓名、手机号或供应商" value={search} onChange={e=>{setSearch(e.target.value);setSelected([])}}/>
      {!supplierId&&<select aria-label="筛选所属供应商" value={supplier} onChange={e=>{setSupplier(e.target.value);setSelected([])}}><option value="">全部供应商</option><option value="null">未关联供应商</option>{suppliers.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      <Button variant="outline" onClick={()=>{setSearch('');setSupplier('');setSelected([])}}>重置筛选</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {can('create')&&<Button onClick={()=>open({kind:'create'})}>新增用户</Button>}
      {can('delete')&&<Button variant="outline" disabled={!chosen.length} onClick={()=>open({kind:'delete',users:chosen})}>批量删除</Button>}
      {can('resetPassword')&&<Button variant="outline" disabled={chosen.length!==1} onClick={()=>{const user=chosen[0];if(user)open({kind:'password',user})}}>重置密码</Button>}
      {can('create')&&!supplierId&&<Button variant="outline" onClick={()=>file.current?.click()}>导入 JSON</Button>}
      <input ref={file} hidden type="file" accept=".json" onChange={async e=>{
        const f=e.target.files?.[0];e.target.value='';if(!f)return;
        try{const data=JSON.parse(await f.text());if(!Array.isArray(data)||!data.length||data.length>500||data.some(r=>!r?.username||!r?.profile?.supplierId))throw Error();open({kind:'import',data})}
        catch{notify('请使用导出的 JSON 格式，提供所属供应商，每次导入 1 至 500 个新账号。')}
      }}/>
      <Button variant="outline" onClick={exportUsers}>导出 JSON</Button><small>已选 {chosen.length} 人</small>
    </div>
    {(users.isError||suppliers.isError)&&<p role="alert">{users.error?.message||suppliers.error?.message}</p>}
    <div className="overflow-auto rounded-lg border"><table className="w-full text-sm"><thead><tr>
      <th><input type="checkbox" aria-label="全选查询结果" checked={!!visible.length&&chosen.length===visible.length} onChange={e=>setSelected(e.target.checked?visible.map(u=>u.id):[])}/></th>
      {['MCP 用户 ID','用户名','姓名','手机号','邮箱','所属供应商','状态','操作'].map(t=><th className="p-3 text-left" key={t}>{t}</th>)}</tr></thead>
      <tbody>{visible.map(u=><tr className="border-t" key={u.id}><td className="p-2"><input type="checkbox" aria-label={'选择 '+u.username} checked={selected.includes(u.id)} onChange={e=>setSelected(e.target.checked?[...selected,u.id]:selected.filter(id=>id!==u.id))}/></td>
        <td className="whitespace-nowrap p-3">{u.id}</td>
        {[u.username,u.realName,u.phone,u.email,u.supplierName||'未关联供应商',statuses[u.status]||'未知'].map((v,i)=><td key={i} className="p-3">{v||'—'}</td>)}
        <td className="space-x-2">{can('edit')&&<Button variant="outline" onClick={()=>open({kind:'edit',user:u})}>编辑</Button>}{can('delete')&&<Button variant="outline" onClick={()=>open({kind:'delete',users:[u]})}>删除</Button>}</td>
      </tr>)}</tbody></table>{users.isPending?<p className="p-4">正在加载用户…</p>:users.isSuccess&&!visible.length&&<p className="p-4">暂无符合条件的用户</p>}</div>
    {action&&<Dialog open onOpenChange={o=>{if(!o&&!busy)setAction(null)}}><DialogContent><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>
      {action.kind==='delete'?'确认删除以下账号？同一供应商的其他用户将保留。':action.kind==='import'?'将创建 '+action.data.length+' 个账号。请为本批账号设置初始密码。':action.kind==='password'?'设置 '+action.user.username+' 的新密码。':'填写用户信息及所属供应商。'}
    </DialogDescription></DialogHeader><form onSubmit={save} className="space-y-3">
      {(action.kind==='edit'||action.kind==='create')&&<>
        <label className="block">用户名<Input name="username" required readOnly={!!editing} maxLength={50} defaultValue={editing?.username}/></label>
        <label className="block">姓名<Input name="realName" required maxLength={50} defaultValue={editing?.realName}/></label>
        <label className="block">手机号<Input name="phone" required pattern="1[3-9][0-9]{9}" title="请输入 11 位手机号" maxLength={11} defaultValue={editing?.phone??''}/></label>
        <label className="block">邮箱<Input type="email" name="email" maxLength={120} defaultValue={editing?.email??''}/></label>
        <label className="block">所属供应商<select className="block w-full rounded border p-2" name="supplier" required defaultValue={editing?.supplierId??supplierId??supplier}><option value="">请选择</option>{suppliers.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        {can('assignRole')&&<label className="block">角色
          <select name="roleId" required={action.kind==='create'} className="block w-full rounded border p-2" disabled={roles.isPending||roles.isError}>
            <option value="">{roles.isPending?'正在读取角色…':action.kind==='edit'?'保留现有角色':'请选择角色'}</option>
            {roles.data?.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}
          </select>
        </label>}
        {roles.isError&&<p role="alert">角色读取失败：{roles.error.message} <Button type="button" variant="outline" onClick={()=>void roles.refetch()}>重试</Button></p>}
        <label className="block">备注<Input name="remark" maxLength={500} defaultValue={editing?.remark??''}/></label>
        <label className="block">状态<select className="block w-full rounded border p-2" name="status" defaultValue={editing?.status??1}>{statuses.map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label>
      </>}
      {['password','create','import'].includes(action.kind)&&<label className="block">{action.kind==='password'?'新密码':'初始密码'}<Input type="password" name="password" required minLength={8} maxLength={128} autoComplete="new-password" placeholder="至少 8 位"/></label>}
      {action.kind==='create'&&<label className="block">确认密码<Input type="password" name="confirmPassword" required minLength={8} maxLength={128} autoComplete="new-password"/></label>}
      {action.kind==='delete'&&<p>{action.users.map(u=>u.username).join('、')}</p>}
      {error&&<p role="alert" className="text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>setAction(null)}>取消</Button><Button disabled={busy} type="submit">{busy?'处理中…':action.kind==='delete'?'确认删除':'确认保存'}</Button></div>
    </form></DialogContent></Dialog>}
  </section>;
}
