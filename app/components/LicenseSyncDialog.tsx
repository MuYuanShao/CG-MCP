import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listDrugInstances, listLicenseSyncDrugs, syncLicenseSnapshot } from '../services/drugRemote';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';

const selectClass = 'h-9 w-full rounded-md border border-input bg-input-background px-3';

export default function LicenseSyncDialog({ ownerKey, onClose, onSynced }: {
  ownerKey?: string;
  onClose: () => void;
  onSynced: () => void;
}) {
  const [scope, setScope] = useState('supplier');
  const [hospital, setHospital] = useState('');
  const [drug, setDrug] = useState('');
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const hospitals = useQuery({
    queryKey: ['license-sync-hospitals', ownerKey],
    queryFn: ({ signal }) => listDrugInstances(signal),
    retry: false,
    staleTime: 0,
  });
  const authorizedHospital = hospitals.isSuccess && hospitals.data.some(row => row.id === hospital);
  const catalog = useQuery({
    queryKey: ['license-sync-catalog', ownerKey, hospital, search, page],
    queryFn: ({ signal }) => listLicenseSyncDrugs(hospital, search, page, signal),
    enabled: scope === 'drug' && authorizedHospital,
    retry: false,
  });
  const selectedDrug = catalog.isSuccess && !catalog.isFetching &&
    catalog.data.records.some(row => String(row.id) === drug);
  const canSync = authorizedHospital && !hospitals.isFetching && (scope === 'supplier' || selectedDrug);

  function resetCatalog() {
    setDrug('');
    setKeyword('');
    setSearch('');
    setPage(1);
    setError('');
  }

  async function sync() {
    if (!canSync || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setPending(true);
    try {
      await syncLicenseSnapshot(hospital, scope === 'supplier' ? 0 : drug,
        AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]));
      if (!controller.signal.aborted) onSynced();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '证照同步失败');
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="max-h-[85vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>同步证照</DialogTitle>
        <DialogDescription>将授权范围内的最新资料同步到证照列表。</DialogDescription>
      </DialogHeader>
      <fieldset disabled={pending} className="space-y-3">
        <label className="block space-y-2 text-sm">
          <span>同步范围</span>
          <select className={selectClass} value={scope}
            onChange={event => { setScope(event.target.value); resetCatalog(); }}>
            <option value="supplier">企业证照</option>
            <option value="drug">药品产品资质</option>
          </select>
        </label>
        <label className="block space-y-2 text-sm">
          <span>授权医院</span>
          <select className={selectClass} value={hospital} disabled={!hospitals.isSuccess}
            onChange={event => { setHospital(event.target.value); resetCatalog(); }}>
            <option value="">请选择医院</option>
            {hospitals.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        {hospitals.isPending && <p role="status" className="text-sm">正在读取授权医院…</p>}
        {hospitals.isError && <p role="alert" className="text-sm">授权医院读取失败 · {hospitals.error.message}
          {' '}<Button type="button" size="sm" variant="outline" onClick={() => void hospitals.refetch()}>重试</Button>
        </p>}
        {hospitals.isSuccess && !hospitals.data.length && <p role="status" className="text-sm">当前账号没有授权医院。</p>}
        {scope === 'drug' && authorizedHospital && <>
          <form className="flex items-end gap-2" onSubmit={event => {
            event.preventDefault();
            setDrug('');
            setError('');
            setPage(1);
            if (search === keyword.trim() && page === 1) void catalog.refetch();
            setSearch(keyword.trim());
          }}>
            <label className="min-w-0 flex-1 space-y-2 text-sm">
              <span>药品名称或编码</span>
              <Input value={keyword} maxLength={100} onChange={event => setKeyword(event.target.value)} />
            </label>
            <Button type="submit" variant="outline">查找品规</Button>
          </form>
          {catalog.isFetching && <p role="status" className="text-sm">正在读取授权品规…</p>}
          {catalog.isError && <p role="alert" className="text-sm">品规读取失败 · {catalog.error.message}
            {' '}<Button type="button" size="sm" variant="outline" onClick={() => void catalog.refetch()}>重试</Button>
          </p>}
          {catalog.isSuccess && <>
            <label className="block space-y-2 text-sm">
              <span>授权品规</span>
              <select className={selectClass} value={drug} disabled={catalog.isFetching}
                onChange={event => { setDrug(event.target.value); setError(''); }}>
                <option value="">请选择品规</option>
                {catalog.data.records.map(row => <option key={row.id} value={String(row.id)}>
                  {[row.hospitalDrugCode, row.genericName, row.specification].filter(Boolean).join(' · ')}
                </option>)}
              </select>
            </label>
            {!catalog.data.total && <p role="status" className="text-sm">暂无符合条件的品规。</p>}
            {catalog.data.total > catalog.data.pageSize && <div className="flex items-center gap-2 text-sm">
              <Button size="sm" variant="outline" disabled={page === 1 || catalog.isFetching}
                onClick={() => { setDrug(''); setError(''); setPage(page - 1); }}>上一页</Button>
              <span>第 {page} 页</span>
              <Button size="sm" variant="outline" disabled={page * catalog.data.pageSize >= catalog.data.total || catalog.isFetching}
                onClick={() => { setDrug(''); setError(''); setPage(page + 1); }}>下一页</Button>
            </div>}
          </>}
        </>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={onClose}>取消</Button>
        <Button disabled={!canSync || pending} onClick={() => void sync()}>{pending ? '正在同步…' : '开始同步'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
