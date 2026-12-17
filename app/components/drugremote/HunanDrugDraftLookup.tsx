import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { HunanDrug } from '../../services/drugSource';
import { emptyCatalogFilters, listUnifiedDrugs } from '../../services/unifiedDrugCatalog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';

const initialFilters = { keyword: '', manufacturer: '', approvalNo: '' };
const pageSize = 4;
const fields = [
  ['platformItemId', '平台品规ID'], ['genericName', '通用名'], ['tradeName', '商品名'],
  ['dosageForm', '剂型'], ['specification', '规格'], ['manufacturer', '生产厂家'],
  ['approvalNo', '批准文号'], ['insuranceCode', '医保编码'], ['catalogCategory', '目录类别'],
  ['minPackageQty', '最小包装数量'], ['listingPrice', '招采参考价'],
] as const;

export default function HunanDrugDraftLookup({ onApply }: { onApply: (drug: HunanDrug) => void }) {
  const [code, setCode] = useState('');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(initialFilters);
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState('');
  const [applied, setApplied] = useState<HunanDrug>();
  const block = Math.floor(page / 5);
  const query = useQuery({
    queryKey: ['hunan-draft-lookup', filters, block],
    enabled: open,
    queryFn: ({ signal }) => listUnifiedDrugs(block, filters.keyword.trim(), 'HUNAN', signal, {
      ...emptyCatalogFilters, manufacturer: filters.manufacturer.trim(), approvalNo: filters.approvalNo.trim(),
    }),
  });
  const offset = (page % 5) * pageSize;
  const rows = query.data?.records.slice(offset, offset + pageSize) ?? [];
  const record = rows.find(row => row.key === selected);
  const drug = record && Object.fromEntries(fields.map(([key]) => [key, String(record.values[key] ?? '')])) as HunanDrug | undefined;
  const pages = Math.ceil((query.data?.total ?? 0) / pageSize);
  const pageNumbers = [...new Set([0, page - 2, page - 1, page, page + 1, page + 2, pages - 1])]
    .filter(number => number >= 0 && number < pages).sort((a, b) => a - b);

  function search(values: typeof initialFilters) {
    setSelected('');
    setPage(0);
    setFilters(values);
  }

  return <section className="space-y-2 rounded-lg border border-border p-3">
    <label htmlFor="hunan-draft-code" className="text-sm">招采药品编码</label>
    <div className="relative">
      <Input id="hunan-draft-code" className="pr-12" maxLength={100} value={code} placeholder="请输入或点击放大镜查询"
        onChange={event => setCode(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter') { event.preventDefault(); openLookup(); }
        }} />
      <Button type="button" variant="ghost" size="icon" className="absolute inset-y-0 right-0" aria-label="查询招采药品" onClick={openLookup}>
        <Search aria-hidden="true" />
      </Button>
    </div>
    {applied && <p role="status" className="text-sm">已带入 {applied.genericName} 的招采资料，请核对字段并填写采购价。
      {applied.listingPrice && `招采参考价：${applied.listingPrice}。`}
      {applied.insuranceCode && `招采参考医保编码：${applied.insuranceCode}。`}</p>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[96dvh] overflow-y-auto gap-2 p-4 sm:max-w-4xl">
        <DialogHeader><DialogTitle>招采子目录查询</DialogTitle>
          <DialogDescription>单选品规，核对信息后确认回填。</DialogDescription></DialogHeader>
        <form className="grid grid-cols-2 gap-2 sm:grid-cols-3" onSubmit={event => { event.preventDefault(); search(draft); }}>
          {([['keyword', '招采编码或药品名称'], ['manufacturer', '生产厂家'], ['approvalNo', '批准文号']] as const).map(([key, label]) =>
            <label key={key} className="text-sm">{label}<Input maxLength={100} value={draft[key]}
              onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))} /></label>)}
          <div className="col-span-full flex gap-2"><Button size="sm" type="submit"><Search />查询</Button>
            <Button size="sm" variant="outline" type="button" onClick={() => { setDraft(initialFilters); search(initialFilters); }}>重置</Button></div>
        </form>
        {query.isFetching && <p role="status">正在查询招采目录…</p>}
        {query.isError && <p role="alert" className="text-destructive">{query.error.message}</p>}
        {query.isSuccess && !rows.length && <p role="status">暂无匹配数据，可返回手工填写。</p>}
        {!!rows.length && <table className="w-full table-fixed break-words text-left text-xs">
          <thead className="bg-muted"><tr>{['选择', '招采编码', '通用名', '剂型', '规格', '厂家'].map(label =>
            <th key={label} scope="col" className="p-1 first:w-10">{label}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.key} className={row.key === selected ? 'bg-accent' : 'border-b'}>
            <td className="p-1"><input type="radio" name="hunan-lookup-choice" aria-label={`选择 ${row.values.platformItemId} ${row.values.genericName}`}
              checked={row.key === selected} onChange={() => setSelected(row.key)} /></td>
            {['platformItemId', 'genericName', 'dosageForm', 'specification', 'manufacturer'].map(key =>
              <td key={key} className="p-1">{String(row.values[key] || '—')}</td>)}</tr>)}</tbody>
        </table>}
        {query.isSuccess && <nav aria-label="招采子目录分页" className="flex flex-wrap items-center gap-1 text-sm">
          <span className="mr-2">共 {query.data.total} 条</span>
          {pageNumbers.map((number, index) => <span key={number} className="inline-flex items-center gap-1">
            {index > 0 && number - pageNumbers[index - 1]! > 1 && <span>…</span>}
            <Button type="button" size="sm" variant={number === page ? 'default' : 'outline'} aria-label={`第 ${number + 1} 页`}
              aria-current={number === page ? 'page' : undefined} onClick={() => { setPage(number); setSelected(''); }}>{number + 1}</Button>
          </span>)}
        </nav>}
        {drug && <dl aria-label="已选品规详情" className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border p-2 text-xs sm:grid-cols-4">
          {fields.map(([key, label]) => <div key={key} className="min-w-0 break-words"><dt className="text-muted-foreground">{label}</dt><dd>{drug[key] || '—'}</dd></div>)}
          <div><dt className="text-muted-foreground">数据来源</dt><dd>湖南招采</dd></div>
        </dl>}
        <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>取消</Button>
          <Button type="button" disabled={!drug || query.isFetching} onClick={() => {
            if (!drug) return;
            onApply(drug);
            setApplied(drug);
            setCode(drug.platformItemId);
            setOpen(false);
          }}>确认选择</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;

  function openLookup() {
    const values = { ...initialFilters, keyword: code.trim() };
    setDraft(values);
    search(values);
    setOpen(true);
  }
}
