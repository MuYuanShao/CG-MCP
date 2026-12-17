import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';

type Option = { id: number; name: string; code: string };
type MasterLinks = {
  hospital: (Option & { status: number; deleted: number }) | null;
  suppliers: { localSupplierId: number; remoteSupplierId: number; name: string; code: string }[];
  accounts: { id: number; username: string; remoteSupplierId: number; localSupplierId: number | null; supplierName: string | null; enabled: boolean }[];
  hospitalOptions: Option[]; supplierOptions: Option[];
};
export default function DrugMasterLinkSettings({ instance,localSupplierId }: { instance: string;localSupplierId?:number }) {
  const endpoint = `/spd-instances/${encodeURIComponent(instance)}/drug-master-links`;
  const query = useQuery({ queryKey: ['drug-settings', instance, 'masters'], queryFn: async () =>
    (await requestJson<MasterLinks>(endpoint)).data });
  return <section className="space-y-3 rounded border p-4">
    <h2 className="font-medium">医院与供应商主数据关联</h2>
    <p className="text-sm text-slate-500">先在医院管理、供应商管理建立资料，再确认两端身份。保存后，本企业下的启用账号会自动继承该院的供应商映射。合作须经院方审批，药品范围由 SPD-Z 授权。</p>
    {query.isPending && <p>正在加载主数据关联…</p>}
    {query.isError && <p role="alert" className="text-red-600">{query.error.message}</p>}
    {query.isSuccess && <Editor key={`${instance}:${localSupplierId??''}`} instance={instance} data={query.data} endpoint={endpoint} localSupplierId={localSupplierId} />}
  </section>;
}
function Editor({ instance, data, endpoint,localSupplierId }: { instance: string; data: MasterLinks; endpoint: string;localSupplierId?:number }) {
  const client = useQueryClient();
  const [hospital, setHospital] = useState(String(data.hospital?.id ?? ''));
  const [local, setLocal] = useState(localSupplierId?String(localSupplierId):'');
  const [remote, setRemote] = useState(String(data.suppliers.find(s=>s.localSupplierId===localSupplierId)?.remoteSupplierId??''));
  const [removing,setRemoving]=useState<{name:string;suffix:string;hospital:boolean}>();
  const unlink = useMutation({mutationFn:(suffix:string)=>requestJson<MasterLinks>(endpoint+suffix,{method:'DELETE'}),
    onSuccess:async result=>{
      client.setQueryData(['drug-settings',instance,'masters'],result.data);
      if(!result.data.hospital)setHospital('');
      setRemote('');
      setRemoving(undefined);
      save.reset();
      await client.invalidateQueries();
    },
  });
  const busy=unlink.isPending;
  const save = useMutation({ mutationFn: async () => {
    const ids = [hospital, local, remote].map(Number);
    if (!ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('请选择医院和 MCP 供应商，并填写有效的 SPD-Z 供应商 ID。');
    return requestJson<MasterLinks>(endpoint, { method: 'PUT', body: JSON.stringify({ hospitalId: ids[0], localSupplierId: ids[1], remoteSupplierId: ids[2] }) });
  }, onSuccess: async result => {
    client.setQueryData(['drug-settings', instance, 'masters'], result.data);
    await Promise.all(['drug-remote', 'hospitals', 'suppliers', 'supplier-hospital-relations'].map(key => client.invalidateQueries({ queryKey: [key] })));
  } });
  return <div className="space-y-3">
    {data.hospital && <div className="flex flex-wrap items-center gap-2">
      <p>已关联医院：{data.hospital.name}（{data.hospital.code}）{data.hospital.status !== 1 || data.hospital.deleted !== 0 ? ' · 已停用，药品访问关闭' : ''}</p>
      <Button type="button" variant="outline" disabled={busy||save.isPending||data.suppliers.length>0}
        onClick={()=>setRemoving({name:data.hospital!.name,suffix:`/hospital/${data.hospital!.id}`,hospital:true})}>解除医院关联</Button>
      {data.suppliers.length>0&&<span className="text-xs text-muted-foreground">请先解除该实例下的供应商关联。</span>}
    </div>}
    <form className="max-w-2xl space-y-3" onSubmit={event => { event.preventDefault(); if(!busy)save.mutate(); }}>
      <label className="block text-sm">MCP 医院<select aria-label="MCP 医院" required disabled={!!data.hospital || save.isPending} className="ml-3 rounded border p-2" value={hospital} onChange={e => { setHospital(e.target.value); save.reset(); }}>
        <option value="">请选择医院</option>{data.hospital && !data.hospitalOptions.some(h => h.id === data.hospital?.id) && <option value={data.hospital.id}>{data.hospital.name}（{data.hospital.code}）</option>}
        {data.hospitalOptions.map(h => <option key={h.id} value={h.id}>{h.name}（{h.code}）</option>)}
      </select></label>
      <label className="block text-sm">MCP 供应商<select aria-label="MCP 供应商" required disabled={save.isPending||!!localSupplierId} className="ml-3 rounded border p-2" value={local} onChange={e => { setLocal(e.target.value); save.reset(); }}>
        <option value="">请选择供应商</option>{data.supplierOptions.map(s => <option key={s.id} value={s.id}>{s.name}（{s.code}）</option>)}
      </select></label>
      <label className="block text-sm">SPD-Z 供应商名单 ID<Input required disabled={save.isPending} type="number" min="1" step="1" max={Number.MAX_SAFE_INTEGER} value={remote} onChange={e => { setRemote(e.target.value); save.reset(); }} /></label>
      <p className="text-xs text-slate-500">填供应商数据库 ID，不是企业平台编号。已保存的医院和供应商对应关系不可直接覆盖；身份变更需先核对历史业务。</p>
      {save.isError && <p role="alert" className="text-red-600">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="text-emerald-700">主数据关联已保存，缺少绑定的本企业账号已同步关联。</p>}
      <Button type="submit" disabled={save.isPending||busy}>{save.isPending ? '保存中…' : '保存主数据关联'}</Button>
    </form>
    {data.suppliers.length > 0 && <table className="w-full text-left text-sm"><thead><tr><th>MCP 供应商</th><th>SPD-Z 名单 ID</th><th>操作</th></tr></thead><tbody>
      {data.suppliers.map(s => <tr key={s.localSupplierId}><td>{s.name}（{s.code}，ID {s.localSupplierId}）</td><td>{s.remoteSupplierId}</td><td>
        <Button type="button" variant="outline" size="sm" disabled={busy||save.isPending} onClick={()=>{
          unlink.reset();
          setRemoving({name:s.name,suffix:`/suppliers/${s.localSupplierId}?remoteSupplierId=${s.remoteSupplierId}`,hospital:false});
        }}>解除供应商关联</Button></td></tr>)}
    </tbody></table>}
    {unlink.isSuccess&&<p role="status" className="text-emerald-700">主数据关联已解除。</p>}
    <Dialog open={!!removing} onOpenChange={open=>{if(!open&&!busy){setRemoving(undefined);unlink.reset();}}}>
      <DialogContent><DialogHeader><DialogTitle>解除{removing?.hospital?'医院':'供应商'}关联</DialogTitle>
        <DialogDescription>解除「{removing?.name}」后，将停用{removing?.hospital?'该实例的药品接入和':'对应的'}用户身份绑定。历史审批和业务记录保留。</DialogDescription>
      </DialogHeader>
      {unlink.isError&&<p role="alert" className="text-destructive">{unlink.error.message}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={()=>{setRemoving(undefined);unlink.reset();}}>取消</Button>
        <Button variant="destructive" disabled={busy||!removing} onClick={()=>{if(removing)unlink.mutate(removing.suffix);}}>确认解除</Button>
      </div>
      </DialogContent>
    </Dialog>
    {data.accounts.length > 0 && <div className="text-sm"><h3 className="font-medium">现有用户身份回查</h3>{data.accounts.map(a => <p key={a.id}>{a.username} → {a.supplierName ?? '尚未关联 MCP 供应商'} → SPD-Z ID {a.remoteSupplierId}{a.enabled ? '' : ' · 绑定已停用'}</p>)}</div>}
  </div>;
}
