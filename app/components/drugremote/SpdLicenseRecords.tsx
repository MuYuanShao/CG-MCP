import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getLicenseSnapshot, getSpdLicenseFile, listDrugInstances, syncLicenseSnapshot } from '../../services/drugRemote';
import { emptyCatalogFilters, listUnifiedDrugs } from '../../services/unifiedDrugCatalog';
import LicenseAttachment from '../LicenseAttachment';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';

const licenseLabels: Record<string, string> = {
  BUSINESS_LICENSE: '营业执照', OPERATION_LICENSE: '经营许可证', GSP_CERT: 'GSP证书',
  GMP_CERT: 'GMP证书', AUTHORIZATION: '法人授权委托书', QUALITY_AGREEMENT: '质量保证协议',
  REGISTRATION: '药品注册证书', IMPORT_REG: '进口药品注册证', INSPECTION: '药品检验报告书',
  PACKAGE_INSERT: '药品说明书', BIO_BATCH: '生物制品批签发证明', SUPPLEMENT: '药品补充申请批件',
};

export default function SpdLicenseRecords({ ownerKey }: { ownerKey: string }) {
  const [scope, setScope] = useState<'supplier' | 'drug_product'>('supplier');
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [hospital, setHospital] = useState('');
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState('');
  const hospitals = useQuery({
    queryKey: ['spd-license-hospitals', ownerKey],
    queryFn: ({ signal }) => listDrugInstances(signal),
    retry: false,
  });
  const catalog = useQuery({
    queryKey: ['spd-license-catalog', ownerKey, page, search, hospital],
    queryFn: ({ signal }) => listUnifiedDrugs(page, search, 'HOSPITAL', signal, emptyCatalogFilters, hospital),
    enabled: scope === 'drug_product' && !!hospital,
    retry: false,
  });
  const instance = hospitals.data?.find(item => item.id === hospital);
  const selected = !instance ? undefined : scope === 'supplier' ? { instanceId: instance.id, drugId: 0 }
    : catalog.data?.records.find(row => row.key === selection && row.instanceId === instance.id);
  const client = useQueryClient();
  const snapshotKey = ['spd-current-licenses', ownerKey, selected?.instanceId, selected?.drugId];
  const hasSelection = !!selected?.instanceId && selected.drugId != null;
  const sync = useQuery({
    queryKey: ['spd-license-auto-sync', ownerKey, selected?.instanceId, selected?.drugId],
    enabled: hasSelection,
    refetchOnMount: 'always',
    refetchInterval: 60_000,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      try {
        return await syncLicenseSnapshot(selected!.instanceId!, selected!.drugId!, signal);
      } finally {
        if (!signal.aborted) await client.invalidateQueries({ queryKey: snapshotKey, exact: true });
      }
    },
  });
  const licenses = useQuery({
    queryKey: snapshotKey,
    queryFn: ({ signal }) => getLicenseSnapshot(selected!.instanceId!, selected!.drugId!, signal),
    enabled: hasSelection,
    retry: false,
  });
  const [preview, setPreview] = useState<{ id: string; category: string; title: string }>();
  const attachment = useQuery({
    queryKey: ['spd-license-preview', ownerKey, selected?.instanceId, selected?.drugId, preview?.id],
    enabled: !!preview && hasSelection,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => getSpdLicenseFile(selected!.instanceId!, selected!.drugId!,
      preview!.category, preview!.id.split(':')[1]!, signal),
  });
  return <section aria-label="SPD 院方证照" className="space-y-3 rounded-lg border border-border bg-background p-5">
    <h2 className="font-medium">SPD 院方证照</h2>
    <div role="group" aria-label="证照范围" className="flex flex-wrap gap-2">
      <Button variant={scope === 'supplier' ? 'default' : 'outline'} aria-pressed={scope === 'supplier'}
        onClick={() => { setScope('supplier'); setPreview(undefined); }}>供应商证照</Button>
      <Button variant={scope === 'drug_product' ? 'default' : 'outline'} aria-pressed={scope === 'drug_product'}
        onClick={() => { setScope('drug_product'); setPreview(undefined); }}>药品产品资质</Button>
    </div>
    <p className="text-sm text-muted-foreground">{scope === 'supplier'
      ? '选择医院后，自动同步该院绑定供应商的企业证照。'
      : '选择医院和药品后，自动同步该品规的药品资质。'}</p>
    {hospitals.isError && <p role="alert">授权医院读取失败 · {hospitals.error.message}</p>}
    {hospitals.isSuccess && !hospitals.data.length && <p role="status">当前账号没有绑定且启用的院方供应商授权。</p>}
    <label className="block text-sm">医院<select className="ml-2 rounded-lg border p-2" value={hospital} onChange={event => {
      setHospital(event.target.value); setPage(0); setSelection(''); setPreview(undefined);
    }}>
      <option value="">请选择授权医院</option>
      {hospitals.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {scope === 'drug_product' && !!hospital && <><form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault(); setSelection(''); setPreview(undefined); setPage(0); setSearch(keyword.trim());
    }}>
      <label className="text-sm">药品名称或编码<Input value={keyword} maxLength={100} onChange={event => setKeyword(event.target.value)} /></label>
      <Button type="submit">查询</Button>
    </form>
    {catalog.isFetching && <p role="status">正在读取院方药品目录…</p>}
    {catalog.isError && <p role="alert">院方目录读取失败 · {catalog.error.message} <Button variant="outline" onClick={() => void catalog.refetch()}>重试</Button></p>}
    {catalog.isSuccess && <>
      <label className="block text-sm">授权品规<select className="ml-2 max-w-full rounded-lg border p-2" value={selection} onChange={event => { setSelection(event.target.value); setPreview(undefined); }}>
        <option value="">请选择品规</option>
        {catalog.data.records.map(row => <option key={row.key} value={row.key}>{[row.hospitalName ?? row.instanceId, row.values.hospitalDrugCode, row.values.genericName, row.values.specification].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {!catalog.data.total && <p role="status">当前账号没有符合条件的授权院方品规。</p>}
      {catalog.data.total > catalog.data.pageSize && <div className="flex items-center gap-2">
        <Button variant="outline" disabled={!page} onClick={() => { setSelection(''); setPreview(undefined); setPage(page - 1); }}>上一页</Button>
        <span>第 {page + 1} 页 · 共 {catalog.data.total} 条</span>
        <Button variant="outline" disabled={(page + 1) * catalog.data.pageSize >= catalog.data.total} onClick={() => { setSelection(''); setPreview(undefined); setPage(page + 1); }}>下一页</Button>
      </div>}
    </>}
    </>}
    {selected?.instanceId && selected.drugId != null && <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={sync.isFetching} onClick={() => void sync.refetch({ cancelRefetch: false })}>
        {sync.isFetching ? '正在同步…' : '立即同步'}
      </Button>
      {licenses.data?.syncedAt && <span className="text-sm text-muted-foreground">同步时间：{licenses.data.syncedAt}</span>}
      {sync.isError && <p role="alert">同步失败 · {sync.error.message}</p>}
    </div>}
    {selected && licenses.isFetching && <p role="status">正在读取 MCP 证照副本…</p>}
    {selected && licenses.isError && <p role="alert">院方证照读取失败 · {licenses.error.message} <Button variant="outline" onClick={() => void licenses.refetch()}>重试</Button></p>}
    {selected && licenses.isSuccess && !licenses.isFetching && (!licenses.data.syncedAt
      ? <p role="alert">当前查询范围尚无本地证照副本。</p>
      : !licenses.data.current.some(item => item.category === scope) ? <p role="status">暂无院方正式证照。</p>
      : <div className="space-y-4">{[scope].map(category => {
        const records = licenses.data.current.filter(item => item.category === category);
        return <section key={category} className="space-y-2">
          <h3 className="font-medium">{category === 'supplier' ? '企业证照' : '药品产品资质'}</h3>
          {!records.length && <p className="text-sm text-muted-foreground">暂无证照记录</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{records.map(item => {
            const title = licenseLabels[item.licenseType] ?? item.licenseType;
            return <article key={item.id} className="space-y-2 rounded-lg border p-3">
              <h4 className="font-medium">{title}</h4>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all text-sm">
                {[['证照编号', item.licenseNo], ['签发日期', item.issueDate], ['有效期至', item.expiryDate], ['附件', item.fileName]].map(([label, value]) =>
                  <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd>{value || '—'}</dd></div>)}
              </dl>
              {item.fileName && <Button size="sm" variant="outline" onClick={() => setPreview({ id: item.id, category, title })}>预览附件</Button>}
            </article>;
          })}</div>
        </section>;
      })}</div>)}
    <Dialog open={!!preview && hasSelection} onOpenChange={open => { if (!open) setPreview(undefined); }}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader><DialogTitle>{preview?.title} · 附件预览</DialogTitle>
          <DialogDescription>院方当前附件，由 SPD 按授权提供。</DialogDescription></DialogHeader>
        {attachment.isPending && <p role="status">正在读取附件…</p>}
        {attachment.isError && <p role="alert">{attachment.error.message}</p>}
        {attachment.data && <LicenseAttachment key={preview?.id} {...attachment.data} title={preview?.title ?? '证照附件'} />}
      </DialogContent>
    </Dialog>
  </section>;
}
