import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { DrugIdentifier } from '../../services/drugCatalogFields';
import { drugPurchaseBase, purchaseDecimal } from '../../services/drugPurchases';
import { readSupplyOrders, type SupplyDocumentState, type SupplyOrderRow } from '../../services/drugSupplies';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import ProcurementPagination from './ProcurementPagination';

const documentStates = {
  DRAFT: { label: '草稿', variant: 'secondary' },
  SPLIT: { label: '已拆分', variant: 'outline' },
  PENDING: { label: '提交待受理', variant: 'secondary' },
  ACCEPTED: { label: '院方已受理', variant: 'default' },
  BLOCKED: { label: '投递受阻', variant: 'destructive' },
} as const;

const inboundLabels: Partial<Record<string, string>> = {
  PENDING: '待到货／验收',
  VERIFYING: '院方验收中',
  CONFIRMED: '院方已确认验收',
  PARTIALLY_RECEIVED: '分批验收中',
  INBOUND_COMPLETE: '全部实收',
  INBOUND_PARTIAL: '验收结束，有拒收',
  INBOUND_REJECTED: '验收结束，全部拒收',
  CANCELLED: '院方已取消',
};

const columns = ['供货单号（GH）', '原采购单号（CG）', '父供货单号', '绑定企业', '收货机构及地址',
  '供货状态', '本次供货数量', '正式提交金额', '关联入库单（RK）', '院方验收状态', '最近核对时间'];

type Filters = { keyword: string; state: SupplyDocumentState | '' };
const defaultFilters: Filters = { keyword: '', state: '' };

type SupplyOrdersProps = {
  instance: string;
  ownerKey: string;
  active: boolean;
  listToolbar?: ReactNode;
  onOpen: (row: SupplyOrderRow, trigger: HTMLButtonElement) => void;
  onOpenPurchase: (id: DrugIdentifier) => void;
};

function quantityLabel(row: SupplyOrderRow) {
  const quantities = row.documentQuantities;
  if (!Array.isArray(quantities)) return '数量待核实';
  if (!quantities.length) return row.documentState === 'DRAFT' ? '尚无已保存数量' : '数量待核实';
  const text = quantities.map(({ quantity, unit }) => {
    const value = purchaseDecimal(quantity);
    return value === '待确认' ? '数量待核实' : `${value} ${unit || '（单位待确认）'}`;
  }).join('；');
  return row.documentState === 'DRAFT' ? `已填 ${text}` : text;
}

function submittedAmount(row: SupplyOrderRow) {
  if (row.documentState === 'DRAFT') return '未正式提交';
  if (row.documentState === 'SPLIT') return '由子单提交';
  const amount = purchaseDecimal(row.submittedAmount);
  return amount === '待确认' ? '金额待核实' : `人民币 ${amount}`;
}

export default function DrugSupplyOrders(props: SupplyOrdersProps) {
  return <SupplyOrders key={JSON.stringify([props.instance, props.ownerKey])} {...props} />;
}

function SupplyOrders({ instance, ownerKey, active, listToolbar, onOpen, onOpenPurchase }: SupplyOrdersProps) {
  const [draft, setDraft] = useState(defaultFilters);
  const [applied, setApplied] = useState(defaultFilters);
  const [page, setPage] = useState(0);
  const orders = useQuery({
    queryKey: ['drug-supply-orders', instance, ownerKey, page, applied.keyword, applied.state],
    enabled: active,
    queryFn: ({ signal }) => readSupplyOrders(drugPurchaseBase(instance), page, applied.keyword, applied.state, signal),
    retry: false,
  });
  // Keep the current result mounted while returning from the workbench so its opener can regain focus.
  const data = orders.isSuccess ? orders.data : undefined;
  const apply = (filters: Filters) => {
    const keyword = filters.keyword.trim();
    if (page === 0 && applied.keyword === keyword && applied.state === filters.state) {
      if (active && !orders.isFetching) void orders.refetch();
      return;
    }
    setApplied({ keyword, state: filters.state });
    setPage(0);
  };

  return <section aria-label="供货单台账" className="min-w-0 space-y-3">
    {listToolbar && <div className="flex flex-wrap items-center justify-between gap-2">
      {listToolbar}
      <Button type="button" variant="outline" size="sm" disabled={orders.isFetching} onClick={() => void orders.refetch()}>
        刷新供货单
      </Button>
    </div>}
    <div className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
    <form aria-label="供货单筛选" className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      apply(draft);
    }}>
      <label className="min-w-44 flex-1 space-y-1 text-sm sm:max-w-64">采购单号或供货单号
        <Input value={draft.keyword} maxLength={100} onChange={event => setDraft({ ...draft, keyword: event.target.value })} />
      </label>
      <label className="min-w-36 space-y-1 text-sm">供货状态
        <Select value={draft.state || 'ALL'} onValueChange={value => setDraft({
          ...draft, state: value === 'ALL' ? '' : value as SupplyDocumentState,
        })}>
          <SelectTrigger className="w-full" aria-label="供货状态"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">全部状态</SelectItem>
            {Object.entries(documentStates).map(([code, status]) => <SelectItem key={code} value={code}>{status.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={orders.isFetching}>查询供货单</Button>
        <Button type="button" variant="outline" onClick={() => {
          setDraft(defaultFilters);
          apply(defaultFilters);
        }}>重置筛选</Button>
      </div>
    </form>
    {active && (orders.isFetching || orders.isPending) && <p role="status" className="text-sm">正在查询供货单…</p>}
    {active && orders.isError && !orders.isFetching && <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">{orders.error.message}</p>
      <Button type="button" variant="outline" onClick={() => void orders.refetch()}>重试查询</Button>
    </div>}
    {data && <>
      {data.content.length === 0 && <p className="text-sm">当前条件下没有供货单</p>}
      {data.content.length > 0 && <Table aria-label="供货单台账列表" aria-busy={orders.isFetching}>
        <TableHeader><TableRow>
          {columns.map(label => <TableHead key={label} scope="col">{label}</TableHead>)}
          <TableHead scope="col" className="sticky right-0 z-10 border-l bg-card">操作</TableHead>
        </TableRow></TableHeader>
        <TableBody>{data.content.map(row => {
          const status = documentStates[row.documentState];
          const hasFormalLeaf = row.documentState !== 'DRAFT' && row.documentState !== 'SPLIT';
          const acceptance = row.inboundStatus ? inboundLabels[row.inboundStatus] : undefined;
          return <TableRow key={row.nodeId}>
            <TableCell><Button type="button" variant="link" size="sm" className="px-0" data-supply-node-id={row.nodeId} onClick={event => onOpen(row, event.currentTarget)}>
              {row.supplyNumber}
            </Button></TableCell>
            <TableCell><Button type="button" variant="link" size="sm" className="px-0" onClick={() => onOpenPurchase(row.purchaseId)}>
              {row.purchaseNumber}
            </Button></TableCell>
            <TableCell>{row.parentId === null ? '根节点' : row.parentSupplyNumber || '父单号待核实'}</TableCell>
            <TableCell>{row.supplierName || '企业待核实'}</TableCell>
            <TableCell><div className="max-w-48 min-w-28 whitespace-normal break-words">
              <p>{row.receivingOrganizationName || (hasFormalLeaf ? '机构待核实' : '机构待院方配置')}</p>
              <p className="text-muted-foreground">{row.receivingAddress || (hasFormalLeaf ? '提交地址未记录或待核实' : '地址待院方配置')}</p>
            </div></TableCell>
            <TableCell><Badge variant={status?.variant ?? 'outline'}>{status?.label ?? '供货状态待核实'}</Badge></TableCell>
            <TableCell className="tabular-nums">{row.documentState === 'SPLIT'
              ? <Button type="button" variant="link" size="sm" className="px-0" onClick={event => onOpen(row, event.currentTarget)}>查看子单</Button>
              : quantityLabel(row)}</TableCell>
            <TableCell className="tabular-nums">{submittedAmount(row)}</TableCell>
            <TableCell>{row.inboundNumber || (hasFormalLeaf ? '单号待院方核实' : '—')}</TableCell>
            <TableCell>
              {acceptance ? <Badge variant="outline">{acceptance}</Badge>
                : hasFormalLeaf || row.inboundNumber ? '待院方核实' : '—'}
              {acceptance && row.inboundVerificationPending && <p className="text-muted-foreground">最新结果待院方核实</p>}
            </TableCell>
            <TableCell className="tabular-nums">{row.inboundCheckedAt
              ? <time dateTime={row.inboundCheckedAt}>{row.inboundCheckedAt.replace('T', ' ')}</time>
              : '—'}</TableCell>
            <TableCell className="sticky right-0 border-l bg-card">
              <Button type="button" variant="outline" size="sm" onClick={event => onOpen(row, event.currentTarget)}>
                打开供货单工作台
              </Button>
            </TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>}
      <ProcurementPagination label="供货单分页" currentPage={page} pageSize={data.size} total={data.totalElements}
        previousLabel="上一页" nextLabel="下一页" onPageChange={setPage} busy={orders.isFetching}
        summary={<>共 {data.totalElements} 张，第 {page + 1} 页</>} />
    </>}
    </div>
  </section>;
}
