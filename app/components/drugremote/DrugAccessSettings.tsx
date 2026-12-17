import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import { listInstances } from '../../services/integration';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import DrugMasterLinkSettings from './DrugMasterLinkSettings';

type Config = { apiBaseUrl: string; clientId: string; secretEnv: string; enabled: boolean };
type Binding = { supplierId: number; enabled: boolean };
type User = { id: number; username: string; realName: string; status: number };
const base = (id: string) => `/spd-instances/${encodeURIComponent(id)}`;

export default function DrugAccessSettings() {
  const [instance, setInstance] = useState('');
  const instances = useQuery({ queryKey: ['drug-settings', 'instances'], queryFn: listInstances });
  return <><InboundSyncSettings /><details className="rounded border bg-white p-4">
    <summary className="cursor-pointer font-medium">药品接入配置与用户绑定</summary>
    <p className="my-3 text-sm text-slate-500">维护医院接入与用户身份。用户只能访问在 SPD 同时获授权的供应商范围。</p>
    {instances.isPending && <p>正在加载医院实例…</p>}
    {instances.isError && <p role="alert" className="text-red-600">{instances.error.message}</p>}
    <label className="flex items-center gap-3">配置医院
      <select className="rounded border p-2" value={instance} onChange={event => setInstance(event.target.value)}>
        <option value="">请选择医院实例</option>{instances.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    {instances.isSuccess && !instances.data.length && <p className="mt-3">请先在系统设置中建立医院对接实例。</p>}
    {instance && <InstanceSettings key={instance} instance={instance} />}
  </details></>;
}

type PausedInboundSync = {
  rootId: string;
  instanceId: string;
  purchaseId: string;
  supplierId: string;
  lastFailureCode: 'AUTHORIZATION' | 'RESULT_REVIEW' | 'RETRY_EXHAUSTED' | 'TEMPORARY';
  failureCount: number;
  paused: boolean | number;
};

const inboundFailureLabels = {
  AUTHORIZATION: '授权待核对',
  RESULT_REVIEW: '院方结果待核对',
  RETRY_EXHAUSTED: '自动重试已耗尽',
  TEMPORARY: '同步持续异常，后台仍在重试',
};

export function InboundSyncSettings({ initiallyOpen = false }: { initiallyOpen?: boolean } = {}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [offset, setOffset] = useState(0);
  const endpoint = '/drug-supply-inbound-sync';
  const client = useQueryClient();
  const tasks = useQuery({
    queryKey: [endpoint, offset],
    queryFn: async () => (await requestJson<PausedInboundSync[]>(`${endpoint}?offset=${offset}`)).data,
    enabled: open,
    refetchInterval: open ? 60_000 : false,
  });
  const resume = useMutation({
    mutationFn: (root: string) => requestJson(`${endpoint}/${encodeURIComponent(root)}/resume`, { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: [endpoint] }),
  });
  return <details open={open} className="rounded border bg-white p-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">验收同步告警</summary>
    {open && <div className="mt-3 space-y-3">
      {tasks.isPending && <p role="status">正在读取同步告警…</p>}
      {tasks.isError && <p role="alert">{tasks.error.message}</p>}
      {resume.isError && <p role="alert">{resume.error.message}</p>}
      {resume.isSuccess && <p role="status">已安排后台重新核对院方结果。</p>}
      {tasks.data?.length === 0 && <p>本页没有验收同步告警。</p>}
      {tasks.data?.map(task => <div key={task.rootId} className="flex flex-wrap items-center gap-3 border-b py-2">
        <span>医院实例 {task.instanceId} · CG {task.purchaseId} · 供应商 {task.supplierId}</span>
        <span>{inboundFailureLabels[task.lastFailureCode]} · 连续失败 {task.failureCount} 次</span>
        {Boolean(task.paused) && <Button variant="outline" disabled={resume.isPending} onClick={() => resume.mutate(task.rootId)}>恢复同步</Button>}
      </div>)}
      {offset > 0 && <Button variant="outline" onClick={() => setOffset(offset - 50)}>上一页</Button>}
      {tasks.data?.length === 50 && <Button variant="outline" onClick={() => setOffset(offset + 50)}>下一页</Button>}
    </div>}
  </details>;
}

function InstanceSettings({ instance }: { instance: string }) {
  const config = useQuery({ queryKey: ['drug-settings', instance, 'config'], queryFn: async () =>
    (await requestJson<Config | null>(`${base(instance)}/drug-access-config`)).data });
  return <div className="mt-4 space-y-5">
    {config.isPending && <p>正在加载接入配置…</p>}
    {config.isError && <p role="alert" className="text-red-600">{config.error.message}</p>}
    {config.isSuccess && <ConfigEditor instance={instance} initial={config.data} />}
    <DrugMasterLinkSettings instance={instance} />
    <UserBindings instance={instance} />
  </div>;
}

function ConfigEditor({ instance, initial }: { instance: string; initial: Config | null }) {
  const client = useQueryClient();
  const [form, setForm] = useState<Config>(initial ?? { apiBaseUrl: '', clientId: '', secretEnv: '', enabled: false });
  const save = useMutation({ mutationFn: async () => requestJson(`${base(instance)}/drug-access-config`, {
    method: 'PUT', body: JSON.stringify(form),
  }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['drug-remote'] }); } });
  return <form className="max-w-2xl space-y-3 rounded border p-4" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <h2 className="font-medium">医院接口</h2>
    {([['apiBaseUrl', 'SPD 接口根地址', 'http://localhost:8080'], ['clientId', '接入客户端编号', '与 SPD 授权配置一致'],
      ['secretEnv', '服务端密钥变量名', '例如 SPD_DRUG_LOCAL_SECRET']] as const).map(([key, label, placeholder]) =>
      <label key={key} className="block space-y-1 text-sm"><span>{label}</span><Input required value={form[key]} placeholder={placeholder}
        maxLength={key === 'apiBaseUrl' ? 500 : 100} onChange={event => { setForm(value => ({ ...value, [key]: event.target.value })); save.reset(); }} /></label>)}
    <p className="text-xs text-slate-500">仅填写密钥变量名。实际密钥由服务器配置，页面不读取或保存密钥值。接口地址需在部署白名单内。</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={event => { setForm(value => ({ ...value, enabled: event.target.checked })); save.reset(); }} />启用药品接入</label>
    {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
    {save.isSuccess && <p role="status" className="text-sm text-emerald-700">接入配置已保存。</p>}
    <Button disabled={save.isPending} type="submit">{save.isPending ? '保存中…' : '保存接入配置'}</Button>
  </form>;
}

function UserBindings({ instance }: { instance: string }) {
  const [user, setUser] = useState('');
  const users = useQuery({ queryKey: ['drug-settings', instance, 'users'], queryFn: async () =>
    (await requestJson<User[]>(`${base(instance)}/drug-access-users`)).data });
  return <div className="space-y-3 rounded border p-4">
    <h2 className="font-medium">用户身份绑定</h2>
    {users.isPending && <p>正在加载用户…</p>}
    {users.isError && <p role="alert" className="text-red-600">{users.error.message}</p>}
    <label className="flex items-center gap-3 text-sm">MCP 用户<select className="rounded border p-2" value={user} onChange={event => setUser(event.target.value)}>
      <option value="">请选择用户</option>{users.data?.map(item => <option key={item.id} value={item.id}>{item.username}（{item.realName}）{item.status !== 1 ? ' · 已停用' : ''}</option>)}
    </select></label>
    {user && <BindingLoader key={user} instance={instance} user={user} />}
  </div>;
}

function BindingLoader({ instance, user }: { instance: string; user: string }) {
  const binding = useQuery({ queryKey: ['drug-settings', instance, 'binding', user], queryFn: async () =>
    (await requestJson<Binding | null>(`${base(instance)}/subject-bindings/${user}`)).data });
  if (binding.isPending) return <p>正在加载身份绑定…</p>;
  if (binding.isError) return <p role="alert" className="text-red-600">{binding.error.message}</p>;
  return <BindingEditor instance={instance} user={user} initial={binding.data} />;
}

function BindingEditor({ instance, user, initial }: { instance: string; user: string; initial: Binding | null }) {
  const client = useQueryClient();
  const [supplier, setSupplier] = useState(initial ? String(initial.supplierId) : '');
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const save = useMutation({ mutationFn: () => requestJson(`${base(instance)}/subject-bindings/${user}`, {
    method: 'PUT', body: JSON.stringify({ supplierId: Number(supplier), enabled }),
  }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['drug-remote'] }); } });
  return <form className="max-w-2xl space-y-3" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    <label className="block space-y-1 text-sm"><span>SPD 供应商／配送商名单 ID</span><Input required type="number" min="1" max={Number.MAX_SAFE_INTEGER} step="1" value={supplier} onChange={event => { setSupplier(event.target.value); save.reset(); }} /></label>
    <p className="text-xs text-slate-500">使用 SPD 名单的数据库 ID，不是平台企业编号。保存本地绑定后，仍须在 SPD 配置对应授权；不会自动增加该供应商的药品范围。</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={event => { setEnabled(event.target.checked); save.reset(); }} />启用该用户的药品访问绑定</label>
    {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
    {save.isSuccess && <p role="status" className="text-sm text-emerald-700">MCP 身份绑定已保存；访问结果以 SPD 授权校验为准。</p>}
    <Button disabled={save.isPending} type="submit">{save.isPending ? '保存中…' : '保存身份绑定'}</Button>
  </form>;
}
