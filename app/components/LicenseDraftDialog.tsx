import { useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { listDrugInstances, listLicenseSyncDrugs, type DrugSummary } from '../services/drugRemote';
import { saveTypedLicenseDraft, type TypedLicenseRow } from '../services/licenses';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

export type LicenseDraftType = { code: string; label: string; enterprise: boolean };
const selectClass = 'h-9 w-full rounded-md border border-input bg-input-background px-3';

export default function LicenseDraftDialog({ ownerKey, types, initialType, row, onClose, onSaved }: {
  ownerKey?: string;
  types: LicenseDraftType[];
  initialType: string;
  row?: TypedLicenseRow;
  onClose: () => void;
  onSaved: (type: string, licenseNo: string, target?: { id: number; revision: string; instanceId: string }) => void;
}) {
  const [type, setType] = useState(types.some(item => item.code === initialType) ? initialType : '');
  const [instance, setInstance] = useState(row?.instanceId ?? '');
  const [drug, setDrug] = useState<DrugSummary | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [choice, setChoice] = useState('');
  const lookupButton = useRef<HTMLButtonElement>(null);
  const [licenseNo, setLicenseNo] = useState(row?.licenseNo ?? '');
  const [issueDate, setIssueDate] = useState(row?.issueDate ?? '');
  const [expiryDate, setExpiryDate] = useState(row?.expiryDate ?? '');
  const [file, setFile] = useState<File>();
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedType = types.find(item => item.code === type);
  const hospitals = useQuery({
    queryKey: ['license-draft-hospitals', ownerKey],
    queryFn: ({ signal }) => listDrugInstances(signal),
    enabled: !row,
    retry: false,
    staleTime: 0,
  });
  const validHospital = !!row || (hospitals.isSuccess && hospitals.data.some(h => h.id === instance));
  const catalog = useQuery({
    queryKey: ['license-draft-catalog', ownerKey, instance, search, page],
    queryFn: ({ signal }) => listLicenseSyncDrugs(instance, search, page, signal),
    enabled: lookupOpen && validHospital,
    retry: false,
  });

  const validDrug = !!row || drug !== null;
  const selectedDrug = lookupOpen && catalog.isSuccess && !catalog.isFetching
    ? catalog.data.records.find(item => String(item.id) === choice) : undefined;

  function setLookupSearch(value: string) {
    setChoice('');
    setPage(1);
    if (search === value && page === 1) void catalog.refetch();
    setSearch(value);
  }

  function openLookup() {
    if (!validHospital) return;
    setChoice(drug ? String(drug.id) : '');
    setLookupOpen(true);
  }

  function clearDrug() {
    setDrug(null);
    setChoice('');
    setKeyword('');
    setSearch('');
    setPage(1);
    setLookupOpen(false);
  }

  async function save(submit = false) {
    if (!selectedType || !validHospital || saving) return;
    if (!licenseNo.trim() || (selectedType.enterprise && !expiryDate) || (!selectedType.enterprise && !validDrug)
      || (!row && !file)) {
      setError('请填写带星号的字段');
      return;
    }
    if (issueDate && expiryDate && issueDate > expiryDate) {
      setError('签发日期不能晚于到期日期');
      return;
    }
    if (file && (!/\.pdf$/i.test(file.name) || file.size === 0 || file.size > 10 * 1024 * 1024)) {
      setError('请选择不超过 10 MiB 的 PDF 文件');
      return;
    }
    if (submit && !expiryDate) { setError('保存并提交时请填写到期日期'); return; }
    setSaving(true);
    setError('');
    try {
      const saved = await saveTypedLicenseDraft(type, {
        instanceId: instance,
        drugId: selectedType.enterprise ? null : row?.drugRef ?? String(drug!.id),
        licenseNo: licenseNo.trim(),
        issueDate: issueDate || null,
        expiryDate: expiryDate || null,
        revision: row?.revision ?? null,
      }, file, row?.id);
      onSaved(type, licenseNo.trim(), submit && saved ? { ...saved, instanceId: instance } : undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存证照失败');
    } finally {
      setSaving(false);
    }
  }

  return <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <DialogContent className="max-h-[85vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{row ? '编辑证照' : '新增证照'}</DialogTitle>
        <DialogDescription>保存后可提交院方审核。</DialogDescription>
      </DialogHeader>
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={saving} className="space-y-3">
          <label className="block space-y-2 text-sm">
            <span>证照类型 *</span>
            <select className={selectClass} value={type} disabled={!!row} required
              onChange={event => { setType(event.target.value); clearDrug(); }}>
              <option value="">请选择类型</option>
              {types.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
            </select>
          </label>
          {row ? <p className="text-sm">{row.hospitalName || '授权医院'} · {selectedType?.enterprise
            ? row.supplierName || '当前授权供应商'
            : row.relatedProduct || '原授权品规'}</p> : <label className="block space-y-2 text-sm">
            <span>目标医院 *</span>
            <select className={selectClass} required value={instance}
              onChange={event => { setInstance(event.target.value); clearDrug(); }}>
              <option value="">请选择授权医院</option>
              {hospitals.data?.map(hospital => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
            </select>
          </label>}
          {!row && hospitals.isPending && <p role="status" className="text-sm">正在读取授权医院…</p>}
          {!row && hospitals.isError && <p role="alert" className="text-sm">无法读取授权医院。
            {' '}<Button size="sm" type="button" variant="outline" onClick={() => void hospitals.refetch()}>重试</Button></p>}
          {!row && hospitals.isSuccess && !hospitals.data.length &&
            <p role="status" className="text-sm">当前账号没有授权医院。</p>}
          {selectedType?.enterprise && !row && <p className="text-sm text-muted-foreground">归属对象为该医院绑定的供应商。</p>}
          {selectedType && !selectedType.enterprise && !row && <div className="space-y-2">
            <label htmlFor="license-draft-drug" className="text-sm">授权品规 *</label>
            <div className="relative">
              <Input id="license-draft-drug" className="pr-12" readOnly
                value={drug ? [drug.genericName, drug.specification, drug.hospitalDrugCode].filter(Boolean).join(' · ') : ''}
                placeholder={validHospital ? '点击放大镜选择品规' : '请先选择目标医院'}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    openLookup();
                  }
                }} />
              <Button ref={lookupButton} type="button" variant="ghost" size="icon" aria-label="查找品规" aria-haspopup="dialog"
                className="absolute inset-y-0 right-0" disabled={!validHospital}
                onClick={openLookup}>
                <Search aria-hidden="true" />
              </Button>
            </div>
          </div>}
          <label className="block space-y-2 text-sm">
            <span>证照编号 *</span>
            <Input required maxLength={64} value={licenseNo} onChange={event => setLicenseNo(event.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-2 text-sm"><span>签发日期</span>
              <Input type="date" value={issueDate} onChange={event => setIssueDate(event.target.value)} /></label>
            <label className="space-y-2 text-sm"><span>到期日期{selectedType?.enterprise ? ' *' : ''}</span>
              <Input type="date" required={selectedType?.enterprise} min={issueDate || undefined}
                value={expiryDate} onChange={event => setExpiryDate(event.target.value)} /></label>
          </div>
          <label className="block space-y-2 text-sm"><span>{row ? '替换附件' : 'PDF 附件 *'}</span>
            <Input type="file" required={!row} accept="application/pdf,.pdf"
              onChange={event => setFile(event.target.files?.[0])} /></label>
          {row?.attachmentName && !file && <p className="text-sm text-muted-foreground">{row.attachmentName}</p>}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        <DialogFooter className="mt-4">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={saving || !selectedType || !validHospital || (!selectedType.enterprise && !validDrug)}>{saving ? '正在保存…' : '保存'}</Button>
          <Button type="button" disabled={saving || !selectedType || !validHospital || (!selectedType.enterprise && !validDrug)}
            onClick={() => void save(true)}>保存并提交</Button>
        </DialogFooter>
      </form>
      {lookupOpen && <Dialog open onOpenChange={setLookupOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl"
          onCloseAutoFocus={event => {
            event.preventDefault();
            lookupButton.current?.focus();
          }}>
          <DialogHeader>
            <DialogTitle>选择授权品规</DialogTitle>
            <DialogDescription>从所选医院的授权目录中选择一条品规。</DialogDescription>
          </DialogHeader>
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault();
            setLookupSearch(keyword.trim());
          }}>
            <label className="min-w-48 flex-1 space-y-2 text-sm">
              <span>药品名称或编码</span>
              <Input maxLength={100} value={keyword} onChange={event => setKeyword(event.target.value)} />
            </label>
            <Button type="submit"><Search aria-hidden="true" />查询</Button>
            <Button type="button" variant="outline" onClick={() => {
              setKeyword('');
              setLookupSearch('');
            }}>重置</Button>
          </form>
          {catalog.isFetching && <p role="status" className="text-sm">正在读取品规…</p>}
          {catalog.isError && <p role="alert" className="text-sm">{catalog.error.message}
            {' '}<Button type="button" variant="outline" size="sm" onClick={() => void catalog.refetch()}>重试</Button>
          </p>}
          {catalog.isSuccess && !catalog.isFetching && <>
            {catalog.data.records.length ? <Table className="min-w-max">
              <TableHeader className="bg-muted/30"><TableRow>
                {['选择', '院内编码', '药品名称', '规格', '生产厂家'].map(label => <TableHead key={label}>{label}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {catalog.data.records.map(item => <TableRow key={item.id} data-state={String(item.id) === choice ? 'selected' : undefined}>
                  <TableCell><input type="radio" name="license-drug-choice"
                    aria-label={`选择 ${[item.genericName, item.hospitalDrugCode, item.specification].filter(Boolean).join(' ')}`}
                    checked={String(item.id) === choice} onChange={() => setChoice(String(item.id))} /></TableCell>
                  <TableCell>{item.hospitalDrugCode || '—'}</TableCell>
                  <TableCell>{item.genericName || '—'}</TableCell>
                  <TableCell>{item.specification || '—'}</TableCell>
                  <TableCell>{item.manufacturer || '—'}</TableCell>
                </TableRow>)}
              </TableBody>
            </Table> : <p role="status" className="text-sm">暂无匹配品规</p>}
            <nav aria-label="授权品规分页" className="flex flex-wrap items-center gap-2 text-sm">
              <span>共 {catalog.data.total} 条 · 第 {page} 页</span>
              <Button type="button" size="sm" variant="outline" disabled={page <= 1}
                onClick={() => { setChoice(''); setPage(page - 1); }}>上一页</Button>
              <Button type="button" size="sm" variant="outline" disabled={page * catalog.data.pageSize >= catalog.data.total}
                onClick={() => { setChoice(''); setPage(page + 1); }}>下一页</Button>
            </nav>
          </>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLookupOpen(false)}>取消</Button>
            <Button type="button" disabled={!selectedDrug} onClick={() => {
              if (!selectedDrug) return;
              setDrug(selectedDrug);
              setLookupOpen(false);
            }}>确认选择</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </DialogContent>
  </Dialog>;
}
