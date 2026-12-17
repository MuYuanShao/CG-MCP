import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DrugIdentifier } from '../../services/drugCatalogFields';
import { drugPurchaseBase, readPurchasePlans, readPurchaseDetail, decidePurchase, shipPurchase,
  readPurchaseAcceptance, emptyPurchaseFilter, purchaseDecimal, type PurchaseFilter, type PurchasePlanInbox,
  type PurchaseDecision, type DrugPurchase } from '../../services/drugPurchases';
import { acceptAndCreateSupplyTree, createSupplyTree, readSupplyTree, type SupplyTree } from '../../services/drugSupplies';
import { useFeedback } from '../AppFeedback';
import { Input } from '../ui/input';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../ui/select';
import { Table, TableHeader, TableHead, TableRow, TableBody, TableCell } from '../ui/table';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card } from '../ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Textarea } from '../ui/textarea';
import DrugSupplyTree from './DrugSupplyTree';
import ProcurementPagination from './ProcurementPagination';

type Decision = PurchaseDecision;
type Order = DrugPurchase;
const pageSize = 20;
type PurchaseSummary = PurchasePlanInbox['summary'];
type OpenSupply = (purchaseId: DrugIdentifier, selection?: { nodeId?: string; tree?: SupplyTree; replyUnknown?: boolean; editDraft?: boolean; previewDraft?: boolean }) => void;
const planColumns = ['采购单号', '计划日期', '来源医院', '绑定企业', '收货机构及地址',
  '明细条数', '计划金额', '接单与履约状态', '操作'];
const workspacePlanColumns = ['采购单号', '计划日期', '明细', '金额', '收货机构', '状态', '操作'];

function orderStatus(order: Order) {
  if (order.decision === 'REJECTED') return '已拒绝';
  if (order.decision === 'CONFIRMED') return ({
    CONFIRMED: '已确认，待发货', SHIPPED: '已发货', IN_TRANSIT: '运输中', DELIVERED: '院方已确认到货',
    PARTIALLY_RECEIVED: '分批验收中', INBOUND_COMPLETE: '已入库', INBOUND_PARTIAL: '部分入库', INBOUND_REJECTED: '验收拒收',
    EXCEPTION: '物流异常', DELAYED: '运输延迟', CANCELLED: '已取消',
  } as Record<string, string>)[order.logisticsStatus] ?? '已确认';
  return order.logisticsStatus === 'SENT' ? '待回复' : '当前不可回复';
}

function formatQuantities(rows: PurchaseSummary['quantities'] | undefined, whenEmpty: string) {
  return rows?.length ? rows.map(row => `${purchaseDecimal(row.quantity)} ${row.unit}`).join('；') : whenEmpty;
}

function formatAmounts(rows: PurchaseSummary['amounts'] | undefined, whenEmpty: string) {
  return rows?.length ? rows.map(row => `人民币 ${purchaseDecimal(row.amount)}`).join('；') : whenEmpty;
}

export default function DrugPurchaseInbox({ instance, ownerKey, hospitalName, canReply, canShip = false,
  initiallyExpanded = false, acceptanceOnly = false, active = true, detailAsPage = false,
  preservePlanDetail = false, listToolbar, onOpenSupply, onBoundSupplier, requestedPurchase = null, onCloseRequestedPurchase }: {
  instance: string;
  ownerKey: string;
  hospitalName?: string;
  canReply: boolean;
  canShip?: boolean;
  initiallyExpanded?: boolean;
  acceptanceOnly?: boolean;
  active?: boolean;
  detailAsPage?: boolean;
  preservePlanDetail?: boolean;
  listToolbar?: ReactNode;
  onOpenSupply?: OpenSupply;
  onBoundSupplier?: (name: string | null) => void;
  requestedPurchase?: DrugIdentifier | null;
  onCloseRequestedPurchase?: () => void;
}) {
  const embedded = Boolean(onBoundSupplier);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const open = acceptanceOnly || embedded || expanded;
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<DrugIdentifier | null>(null);
  const planList = useRef<HTMLDetailsElement>(null);
  const [draft, setDraft] = useState<PurchaseFilter>({...emptyPurchaseFilter});
  const [filter, setFilter] = useState<PurchaseFilter>({...emptyPurchaseFilter});
  const [filterError, setFilterError] = useState('');
  const [showProgressFilters, setShowProgressFilters] = useState(false);
  const client = useQueryClient();
  const scope = ['drug-purchase-orders', instance, ownerKey];
  const base = drugPurchaseBase(instance);
  const inbox = useQuery({
    queryKey: [...scope, 'list', acceptanceOnly, page, filter],
    queryFn: ({ signal }) => readPurchasePlans(base, page, filter, signal),
    placeholderData: (previousData, previousQuery) => !acceptanceOnly
      && previousQuery?.queryKey[1] === instance && previousQuery.queryKey[2] === ownerKey
      && previousQuery.queryKey[4] === false ? previousData : undefined,
    enabled: open && active, staleTime: 0,
  });

  const purchaseData = inbox.data ?? null;
  const boundSupplierName = !inbox.isError ? purchaseData?.supplier.name ?? null : null;
  useEffect(() => { onBoundSupplier?.(boundSupplierName); }, [onBoundSupplier, boundSupplierName]);
  const result = inbox.isSuccess && (acceptanceOnly || !inbox.isFetching) && !inbox.isPlaceholderData ? inbox.data : null;
  const plans = !acceptanceOnly && purchaseData === result ? purchaseData : null;
  const summary = plans?.summary;
  const hospital = hospitalName || '当前选定医院';
  const progressFilters = [
    { field: 'replyState', label: '接单状态', options: purchaseData?.replyOptions },
    { field: 'supplyState', label: '供货进度', options: purchaseData?.fulfillmentStatisticsAvailable ? purchaseData.supplyOptions : undefined },
    { field: 'inboundState', label: '入库进度', options: purchaseData?.fulfillmentStatisticsAvailable ? purchaseData.inboundOptions : undefined },
  ] as const;
  const appliedProgress = progressFilters.flatMap(({ field, label, options }) => {
    const value = filter[field];
    return value ? [{ field, label, value: options?.find(option => option.code === value)?.label ?? value }] : [];
  });
  const noOrders = summary?.orderCount === 0;
  const progressQuantitiesKnown = summary?.unknownUnitRows === 0 && summary?.unknownProgressOrders === 0 && summary?.legacyOrderCount === 0;
  const refresh = () => void inbox.refetch();
  const onChanged = () => {
    void client.invalidateQueries({ queryKey: [...scope, 'list'] });
    void client.invalidateQueries({ queryKey: ['drug-supply-orders', instance, ownerKey] });
  };
  const showSelectedDetail = active || preservePlanDetail;
  const detailId = requestedPurchase ?? (showSelectedDetail ? selected : null);
  const sectionedList = detailAsPage || acceptanceOnly;
  const ListSurface = sectionedList ? Card : 'div';
  const StatisticsContainer = sectionedList ? 'details' : 'div';
  const inlineReplyFilter = sectionedList && !!progressFilters[0].options?.length;
  const moreProgressFilters = inlineReplyFilter ? progressFilters.slice(1) : progressFilters;
  const renderProgressFilter = ({ field, label, options }: typeof progressFilters[number]) =>
    <label key={field} className="space-y-1 text-sm">{label}
      <Select value={draft[field] || 'ALL'} disabled={!options?.length || inbox.isFetching}
        onValueChange={value => setDraft({ ...draft, [field]: value === 'ALL' ? '' : value })}>
        <SelectTrigger className="w-full" size={sectionedList ? 'sm' : 'default'} aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">全部状态</SelectItem>
          {options?.map(option => <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>;
  const findOrderTrigger = (id: DrugIdentifier) => Array.from(planList.current?.querySelectorAll<HTMLButtonElement>('button[data-purchase-id]') ?? [])
    .find(button => button.dataset.purchaseId === String(id));
  useEffect(() => {
    if (!showSelectedDetail) {
      setSelected(null);
    }
  }, [showSelectedDetail]);
  const listContent = open && <>
      {sectionedList && <div className="flex flex-wrap items-center justify-between gap-2">
        {listToolbar}
        <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={inbox.isFetching} onClick={refresh}>
          <RefreshCw aria-hidden="true" />{acceptanceOnly ? '刷新验收结果' : '刷新院方订单'}
        </Button>
      </div>}
      <ListSurface className={sectionedList ? 'min-w-0 gap-3 p-3 sm:p-4' : 'space-y-3'}>
        {!acceptanceOnly && !embedded && <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div className="flex gap-2"><dt className="font-medium">授权医院</dt><dd>{hospital}</dd></div>
          {boundSupplierName && <div className="flex gap-2"><dt className="font-medium">绑定企业</dt><dd>{boundSupplierName}</dd></div>}
        </dl>}
        {!acceptanceOnly && !canReply && <p className="text-sm">接单或拒绝需「药品采购单回复」权限。</p>}
        <form aria-label={acceptanceOnly ? '验收结果筛选' : '采购计划筛选'} className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          if (inbox.isFetching) return;
          if (draft.planDateFrom && draft.planDateUntil && draft.planDateFrom > draft.planDateUntil) {
            setFilterError('计划开始日期不得晚于结束日期');
            return;
          }
          setFilterError('');
          setSelected(null);
          setPage(0);
          setFilter({ ...draft });
        }}>
          <label className="min-w-40 flex-1 space-y-1 text-sm sm:max-w-52">采购单号
            <Input className={sectionedList ? 'h-8' : undefined} value={draft.keyword} maxLength={200} onChange={event => setDraft({ ...draft, keyword: event.target.value })} />
          </label>
          <label className="space-y-1 text-sm">计划开始日期
            <Input className={sectionedList ? 'h-8' : undefined} type="date" value={draft.planDateFrom} aria-invalid={!!filterError} onChange={event => setDraft({ ...draft, planDateFrom: event.target.value })} />
          </label>
          <label className="space-y-1 text-sm">计划结束日期
            <Input className={sectionedList ? 'h-8' : undefined} type="date" value={draft.planDateUntil} aria-invalid={!!filterError} onChange={event => setDraft({ ...draft, planDateUntil: event.target.value })} />
          </label>
          {acceptanceOnly ? <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">接单与履约状态</legend>
            {progressFilters.filter(({field, options}) => field === 'replyState' || !!options?.length).map(renderProgressFilter)}
          </fieldset> : inlineReplyFilter && renderProgressFilter(progressFilters[0])}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size={sectionedList ? 'sm' : 'default'} disabled={inbox.isFetching}>{acceptanceOnly ? '查询验收结果' : '查询采购计划'}</Button>
            <Button type="button" variant="outline" size={sectionedList ? 'sm' : 'default'} onClick={() => {
              setDraft({ ...emptyPurchaseFilter });
              setFilter({ ...emptyPurchaseFilter });
              setPage(0);
              setSelected(null);
              setFilterError('');
            }}>重置筛选</Button>
            {!acceptanceOnly && <Button type="button" variant="outline" size={sectionedList ? 'sm' : 'default'} aria-expanded={showProgressFilters}
              onClick={() => setShowProgressFilters(current => !current)}>更多筛选</Button>}
            {!sectionedList && !inbox.isError && <Button type="button" variant="outline" disabled={inbox.isFetching} onClick={refresh}>刷新院方订单</Button>}
          </div>
          {showProgressFilters && <div className="grid w-full gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-3">
            {moreProgressFilters.map(renderProgressFilter)}
          </div>}
          {appliedProgress.length > 0 && <div aria-label="已生效的状态筛选" className="flex w-full flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">已生效</span>
            {appliedProgress.map(({ field, label, value }) => <Badge key={field} variant="secondary">{label} · {value}</Badge>)}
          </div>}
          {filterError && <p role="alert" className="w-full text-sm text-red-700">{filterError}</p>}
        </form>
        {plans && !plans.fulfillmentStatisticsAvailable && <p className="text-sm">
          当前院方版本支持基础查询。供货和入库进度筛选需由院方升级后启用。
        </p>}
      {plans && summary && <StatisticsContainer className="rounded-md border bg-muted/30 text-sm">
        {sectionedList && <summary className="cursor-pointer px-3 py-2 font-medium">筛选结果统计 · {summary.orderCount} 张采购单</summary>}
        <section aria-label="全部筛选结果统计" className="space-y-2 p-3 text-sm">
        <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
          <p className="max-w-40 font-medium tabular-nums">全部筛选结果：{summary.orderCount} 张采购单（当前选定医院）</p>
          <dl className="flex min-w-0 flex-1 flex-wrap gap-x-5 gap-y-3">
            <div className="space-y-1 border-l pl-3 [&_dd]:tabular-nums">
              <dt className="font-medium">采购计划</dt>
              <dd>数量：{formatQuantities(summary.quantities, noOrders ? '0' : '无可汇总数量')}</dd>
              <dd>金额：{formatAmounts(summary.amounts, noOrders ? '人民币 0' : '待核实')}</dd>
            </div>
            <div className="space-y-1 border-l pl-3 [&_dd]:tabular-nums">
              <dt className="font-medium">待供货</dt>
              {plans.fulfillmentStatisticsAvailable ? <>
                <dd>数量：{formatQuantities(summary.remainingSupplyQuantities, noOrders || progressQuantitiesKnown ? '0' : '待核实')}</dd>
                <dd>金额：{formatAmounts(summary.remainingSupplyAmounts, noOrders || (progressQuantitiesKnown
                  && summary.remainingSupplyQuantities?.length === 0 && summary.unknownRemainingMoneyLines === 0) ? '人民币 0' : '待核实')}</dd>
              </> : <dd>待院方升级</dd>}
            </div>
            <div className="space-y-1 border-l pl-3 [&_dd]:tabular-nums">
              <dt className="font-medium">院方已受理供货</dt>
              {plans.supplyStatisticsAvailable || plans.fulfillmentStatisticsAvailable ? <>
                <dd>正式供货单：{summary.acceptedSupplyDocuments ?? '待核实'}</dd>
                <dd>数量：{formatQuantities(summary.acceptedSupplyQuantities, summary.acceptedSupplyDocuments === 0 ? '0' : '待核实')}</dd>
                <dd>金额：{formatAmounts(summary.acceptedSupplyAmounts, summary.acceptedSupplyDocuments === 0 ? '人民币 0' : '待核实')}</dd>
              </> : <dd>待院方升级</dd>}
            </div>
            <div className="space-y-1 border-l pl-3 [&_dd]:tabular-nums">
              <dt className="font-medium">实收入库</dt>
              {plans.fulfillmentStatisticsAvailable ? <>
                <dd>数量：{formatQuantities(summary.inboundAcceptedQuantities, noOrders || progressQuantitiesKnown ? '0' : '待核实')}</dd>
                <dd>金额：{formatAmounts(summary.inboundAcceptedAmounts, noOrders || (progressQuantitiesKnown
                  && summary.inboundAcceptedQuantities?.length === 0 && summary.unknownInboundMoneyLines === 0) ? '人民币 0' : '待核实')}</dd>
              </> : <dd>待院方升级</dd>}
            </div>
          </dl>
        </div>
        {summary.unknownMoneyOrders > 0 && <p>{summary.unknownMoneyOrders} 张单据计划金额待核实，未计入金额合计。</p>}
        {summary.unknownUnitRows > 0 && <p>{summary.unknownUnitRows} 条明细单位待确认，未计入数量合计。</p>}
        {summary.missingPlanDateOrders > 0 && <p>{summary.missingPlanDateOrders} 张历史单据计划日期待确认，按日期筛选时不包含。</p>}
        {!!summary.unknownSupplyMoneyDocuments && <p>{summary.unknownSupplyMoneyDocuments} 张正式供货单金额待核实，未计入金额合计。</p>}
        {!!summary.unknownRemainingMoneyLines && <p>{summary.unknownRemainingMoneyLines} 条待供货明细金额待核实，未计入金额合计。</p>}
        {!!summary.unknownInboundMoneyLines && <p>{summary.unknownInboundMoneyLines} 条实收入库明细金额待核实，未计入金额合计。</p>}
        {!!summary.legacyOrderCount && <p>{summary.legacyOrderCount} 张历史整单的待供货量未计入合计。</p>}
        {!!summary.unknownProgressOrders && <p>{summary.unknownProgressOrders} 张采购单履约进度待核实，待供货量未计入合计。</p>}
      </section></StatisticsContainer>}
      {inbox.isFetching && <p role="status" className="text-sm">正在查询院方订单…</p>}
      {inbox.isError && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="text-sm text-red-700">{inbox.error.message}</p>
        {!acceptanceOnly && !detailAsPage && <Button variant="outline" disabled={inbox.isFetching} onClick={refresh}>重试查询</Button>}
      </div>}
      {result && <>
        {result.content.length === 0 && <p className="text-sm">当前条件下没有采购单</p>}
        {plans && !!plans.content.length && <Table aria-label="院方采购计划列表" className={detailAsPage ? 'min-w-[46rem]' : undefined}>
          <TableHeader className={detailAsPage ? 'bg-muted/50' : undefined}><TableRow>
            {(detailAsPage ? workspacePlanColumns : planColumns).map(label => <TableHead key={label} scope="col">{label}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{plans.content.map(order => {
            const replyCode = order.decision ?? (order.logisticsStatus === 'SENT' ? 'PENDING' : undefined);
            const replyLabel = plans.replyOptions?.find(option => option.code === replyCode)?.label ?? orderStatus(order);
            const supplyLabel = plans.supplyOptions?.find(option => option.code === order.supplyState)?.label;
            const inboundLabel = plans.inboundOptions?.find(option => option.code === order.inboundState)?.label;
            const spent = purchaseDecimal(order.totalAmount);
            const progressUnavailable = plans.fulfillmentStatisticsAvailable ? '待核实' : '待院方升级';
            const noAcceptedSupply = order.acceptedSupplyDocuments === 0;
            const noRemainingSupply = order.supplyState === 'FULLY_SUPPLIED';
            const noInbound = order.inboundState === 'NOT_CREATED' || order.inboundState === 'PENDING';
            const canTakeOrder = order.logisticsStatus === 'SENT' && !order.decision && canReply;
            if (detailAsPage) {
              const displayedStatus = order.logisticsStatus === 'CANCELLED' && replyCode !== 'REJECTED' ? '已取消'
                : replyCode === 'PENDING' ? '待接单'
                : replyCode === 'CONFIRMED'
                  ? (order.inboundState && order.inboundState !== 'NOT_CREATED' ? inboundLabel : supplyLabel) ?? replyLabel
                  : replyLabel;
              return <TableRow key={order.id}>
                <TableCell className="font-medium tabular-nums">{order.orderNumber}</TableCell>
                <TableCell>{order.planDate || '待确认'}</TableCell>
                <TableCell className="tabular-nums">{order.itemCount == null ? '待确认' : `${order.itemCount} 条`}</TableCell>
                <TableCell className="tabular-nums">{spent === '待确认' ? spent : `¥${spent}`}</TableCell>
                <TableCell title={order.receivingAddress || undefined}>{order.receivingOrganizationName || <span className="text-destructive">院方未填</span>}</TableCell>
                <TableCell><Badge variant={replyCode === 'REJECTED' ? 'destructive' : 'secondary'}>{displayedStatus}</Badge></TableCell>
                <TableCell className="text-right"><Button size="sm" variant={canTakeOrder ? 'default' : 'outline'}
                  data-purchase-id={String(order.id)} onClick={() => setSelected(order.id)}>{canTakeOrder ? '去接单' : '查看'}</Button></TableCell>
              </TableRow>;
            }
            return <TableRow key={order.id}>
              <TableCell className="font-medium">{order.orderNumber}</TableCell>
              <TableCell>{order.planDate || '待确认'}</TableCell>
              <TableCell>{hospital}</TableCell>
              <TableCell>{plans.supplier.name}</TableCell>
              <TableCell><div className="max-w-56 min-w-36 whitespace-normal break-words">
                <p>{order.receivingOrganizationName || '机构待院方配置'}</p>
                <p className="truncate text-muted-foreground" title={order.receivingAddress || undefined}>{order.receivingAddress || '地址待院方配置'}</p>
              </div></TableCell>
              <TableCell className="tabular-nums">{order.itemCount ?? '待确认'}</TableCell>
              <TableCell className="tabular-nums">{spent === '待确认' ? spent : `人民币 ${spent}`}</TableCell>
              <TableCell className="space-y-1 text-xs">
                <div className="flex items-center gap-2"><span className="text-muted-foreground">接单</span>
                  <Badge variant={replyCode === 'REJECTED' ? 'destructive' : replyCode === 'CONFIRMED' ? 'default' : 'secondary'}>{replyLabel}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-muted-foreground">供货</span>
                  <Badge variant="outline">{supplyLabel ?? progressUnavailable}</Badge>
                  {(plans.fulfillmentStatisticsAvailable || plans.supplyStatisticsAvailable) && <span className="text-muted-foreground">
                    已受理 {formatQuantities(order.acceptedSupplyQuantities, noAcceptedSupply ? '0' : '待核实')}
                  </span>}
                  {plans.fulfillmentStatisticsAvailable && <span className="text-muted-foreground">
                    待供货 {formatQuantities(order.remainingSupplyQuantities, noRemainingSupply ? '0' : '待核实')}
                  </span>}
                </div>
                <div className="flex items-center gap-2"><span className="text-muted-foreground">入库</span>
                  <Badge variant="outline">{inboundLabel ?? progressUnavailable}</Badge>
                  {plans.fulfillmentStatisticsAvailable && <span className="text-muted-foreground">
                    实收 {formatQuantities(order.inboundAcceptedQuantities, noInbound ? '0' : '待核实')}
                  </span>}
                </div>
              </TableCell>
              <TableCell><Button size="sm" variant="outline" data-purchase-id={String(order.id)} onClick={() => setSelected(order.id)}>
                查看明细
              </Button></TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>}
        {acceptanceOnly && <>
        <Table aria-label="院方验收结果列表"><TableHeader className="bg-muted/50"><TableRow>
          {['采购单号','计划日期','金额（人民币）','接单与履约状态','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}
        </TableRow></TableHeader><TableBody>{result.content.map(order => {
          const replyCode = order.decision ?? (order.logisticsStatus === 'SENT' ? 'PENDING' : undefined);
          const replyLabel = result.replyOptions?.find(option => option.code === replyCode)?.label ?? orderStatus(order);
          const supplyLabel = result.supplyOptions?.find(option => option.code === order.supplyState)?.label;
          const inboundLabel = result.inboundOptions?.find(option => option.code === order.inboundState)?.label;
          return <TableRow key={order.id}>
            <TableCell className="font-medium tabular-nums">{order.orderNumber}</TableCell>
            <TableCell>{order.planDate || '待确认'}</TableCell>
            <TableCell className="text-right tabular-nums">人民币 {purchaseDecimal(order.totalAmount)}</TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-1">
                <Badge variant={replyCode === 'REJECTED' ? 'destructive' : 'secondary'}>{replyLabel}</Badge>
                {supplyLabel && <Badge variant="outline">{supplyLabel}</Badge>}
                {inboundLabel && <Badge variant="outline">{inboundLabel}</Badge>}
              </div>
              {order.acceptedSupplyDocuments !== undefined && <p>正式GH／RK：{order.acceptedSupplyDocuments} 张</p>}
            </TableCell>
            <TableCell>
              <PurchaseAcceptance scope={scope} base={base + '/' + encodeURIComponent(String(order.id))}
                id={order.id} inDialog orderNumber={order.orderNumber} />
            </TableCell>
          </TableRow>;
        })}</TableBody></Table>
        </>}
        {sectionedList ? <ProcurementPagination label={acceptanceOnly ? '验收结果分页' : '采购计划分页'} currentPage={page} pageSize={pageSize}
          total={result.totalElements} onPageChange={setPage} previousLabel="订单上一页" nextLabel="订单下一页"
          summary={<>共 {result.totalElements} 张，第 {page + 1} 页</>} /> : <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p>共 {result.totalElements} 张，第 {page + 1} 页</p>
          {(result.totalElements > pageSize || page > 0) && <div className="flex gap-2">
            <Button variant="outline" disabled={page === 0} onClick={() => setPage(current => current - 1)}>订单上一页</Button>
            <Button variant="outline" disabled={(page + 1) * pageSize >= result.totalElements} onClick={() => setPage(current => current + 1)}>订单下一页</Button>
          </div>}
        </div>}
      </>}
      {selected !== null && !onOpenSupply && !acceptanceOnly && <PurchaseDetail key={selected} scope={scope} base={base + '/' + selected} id={selected}
        canReply={canReply} canShip={canShip} onClose={() => setSelected(null)}
        onChanged={onChanged} />}
      </ListSurface>
    </>;
  return <>
    {acceptanceOnly ? <div className="min-w-0 space-y-3">{listContent}</div> :
      <details ref={planList} open={open} className={embedded || sectionedList ? "min-w-0 space-y-3" : "space-y-3 rounded border bg-white p-4"} onToggle={event => {
        if (embedded) return;
        setExpanded(event.currentTarget.open);
        if (!event.currentTarget.open) setSelected(null);
      }}>
        <summary className={embedded ? "hidden" : "cursor-pointer font-medium"}>院方药品采购单</summary>
        {listContent}
      </details>}
    {onOpenSupply && !acceptanceOnly && detailId !== null && <PurchasePlanDetail
      key={JSON.stringify([instance, ownerKey, detailId])} scope={scope} base={base + '/' + encodeURIComponent(String(detailId))} id={detailId}
      hospital={hospital} supplier={purchaseData?.supplier.name} canReply={canReply} canShip={canShip} workspaceDetail={detailAsPage && requestedPurchase === null}
      ownerKey={ownerKey} active={active || requestedPurchase !== null}
      getTrigger={requestedPurchase === null ? () => findOrderTrigger(detailId) : undefined}
      onOpenSupply={onOpenSupply} onChanged={onChanged}
      onClose={() => {
        setSelected(null);
        if (requestedPurchase !== null) onCloseRequestedPurchase?.();
      }} />}
  </>;
}

const itemColumns = ['原采购药品编码', '院内编码', '药品名称', '规格', '采购单位', '数量', '原采购单价', '金额', '批次要求', '效期要求'];

function PurchasePlanDetail({ scope, base, id, ownerKey, active, hospital, supplier, getTrigger, canReply, canShip, workspaceDetail, onOpenSupply, onClose, onChanged }: {
  scope: string[];
  base: string;
  id: DrugIdentifier;
  ownerKey: string;
  active: boolean;
  hospital: string;
  supplier?: string;
  getTrigger?: () => HTMLElement | undefined;
  canReply: boolean;
  canShip: boolean;
  workspaceDetail: boolean;
  onOpenSupply: OpenSupply;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [page, setPage] = useState(0);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [keyword, setKeyword] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [action, setAction] = useState<'reply' | 'rejection' | 'create' | null>(null);
  const [actionError, setActionError] = useState('');
  const [replyOutcome, setReplyOutcome] = useState<'CONFIRMED' | 'UNKNOWN' | null>(null);
  const actionInFlight = useRef(false);
  const openingSupply = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const mounted = useRef(false);
  const { notify, confirm } = useFeedback();
  const client = useQueryClient();
  const supplyBase = base + '/supply-tree';
  const supplyKey = ['drug-supply-tree', supplyBase, ownerKey];

  useLayoutEffect(() => {
    mounted.current = true;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => { mounted.current = false; };
  }, []);

  const detail = useQuery({
    queryKey: [...scope, 'detail', id, 0], staleTime: 0, enabled: active,
    queryFn: ({ signal }) => readPurchaseDetail(base, 0, signal),
  });
  const firstUnfilteredPage = page === 0 && !keyword;
  const itemPages = useQuery({
    queryKey: [...scope, 'detail', id, page, keyword], staleTime: 0, enabled: active && !firstUnfilteredPage && detail.isSuccess,
    queryFn: ({ signal }) => keyword ? readPurchaseDetail(base, page, signal, keyword) : readPurchaseDetail(base, page, signal),
  });
  const items = firstUnfilteredPage ? detail : itemPages;
  const order = detail.isSuccess ? detail.data.order : null;
  const supportsSearch = detail.data?.itemSearchSupported === true;
  const replyUnknown = order?.logisticsStatus === 'SENT' && !order.decision && replyOutcome === 'UNKNOWN';
  const waitingForReply = order?.logisticsStatus === 'SENT' && !order.decision && !replyOutcome;
  const locallyConfirmed = order?.logisticsStatus === 'SENT' && !order.decision && replyOutcome === 'CONFIRMED';
  const confirmed = order?.decision === 'CONFIRMED' || locallyConfirmed;
  const supply = useQuery({
    queryKey: supplyKey, staleTime: 0, retry: false, enabled: active && confirmed,
    queryFn: ({ signal }) => readSupplyTree(supplyBase, signal),
  });
  const tree = (confirmed || replyUnknown) && supply.isSuccess ? supply.data : null;
  const supplierName = supplier || tree?.source.order.supplierName || '待确认';
  const canCreateDraft = Boolean(tree?.source.canCreate && !tree.rootId && !tree.inboundClosed && !tree.sourceUnavailable);
  const busy = action !== null;
  const refreshing = detail.isFetching || (confirmed && supply.isFetching);

  function openSupply(tree: SupplyTree, unknown = false, editDraft = false) {
    if (openingSupply.current) return;
    openingSupply.current = true;
    onClose();
    onOpenSupply(id, { nodeId: tree.rootId ?? undefined, tree, replyUnknown: unknown, ...(editDraft ? {editDraft: true} : {}) });
  }

  function openCreatedDraft(tree: SupplyTree, outcome: 'CONFIRMED' | 'UNKNOWN') {
    void client.cancelQueries({ queryKey: supplyKey, exact: true });
    client.setQueryData(supplyKey, tree);
    setReplyOutcome(outcome);
    const rootDraft = tree.nodes?.find(node => node.id === tree.rootId && node.state === 'DRAFT');
    if (tree.rootId) openSupply(tree, outcome === 'UNKNOWN', outcome === 'CONFIRMED' && !!rootDraft);
  }

  async function runAction(next: NonNullable<typeof action>, task: () => Promise<void>) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setAction(next);
    setActionError('');
    try {
      await task();
    } catch (error) {
      if (mounted.current) {
        const message = error instanceof Error ? error.message : '采购单操作失败，请刷新后重试。';
        setActionError(message);
        notify.error(message);
      }
      onChanged();
      void client.invalidateQueries({ queryKey: [...scope, 'detail', id] });
      void client.invalidateQueries({ queryKey: supplyKey });
    } finally {
      if (!openingSupply.current) actionInFlight.current = false;
      if (mounted.current && !openingSupply.current) setAction(null);
    }
  }

  async function reply(decision: Decision, replyReason = '') {
    await decidePurchase(base, decision, replyReason);
    onChanged();
    if (mounted.current) {
      setRejecting(false);
      setReason('');
      notify.success('采购单回复已保存');
    }
    await client.invalidateQueries({ queryKey: [...scope, 'detail', id] });
  }

  function refreshDetail() {
    setActionError('');
    onChanged();
    void detail.refetch();
    if (!firstUnfilteredPage) void itemPages.refetch();
    if (confirmed) void supply.refetch();
  }

  const amount = purchaseDecimal(order?.totalAmount);
  const legacy = tree?.source.mode === 'LEGACY_RECEIPTS';
  const status = order && (waitingForReply ? '待接单' : replyUnknown ? '接单结果待核实' : locallyConfirmed ? '已确认，待发货'
    : order.logisticsStatus === 'CANCELLED' && order.decision !== 'REJECTED' ? '已取消' : orderStatus(order));
  const matches = items.isSuccess && !items.isFetching ? items.data : null;
  const openSupplyButton = tree?.rootId && <Button data-purchase-id={String(id)} disabled={busy || refreshing}
    onClick={() => openSupply(tree, replyUnknown)}>打开供货单</Button>;
  const renderContent = (inlineActions?: ReactNode) => <>
      <div className="min-h-0 min-w-0 space-y-3 overflow-y-auto">
        {detail.isPending && <p role="status" className="text-sm">正在查询采购单明细…</p>}
        {detail.isError && <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>}
        {order && <>
          <dl className={workspaceDetail
            ? "grid grid-cols-2 items-start gap-x-5 gap-y-3 rounded-md bg-muted/30 p-3 text-sm sm:grid-cols-4 xl:grid-cols-5"
            : "flex flex-wrap items-start gap-x-5 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm"}>
            <div><dt className="text-muted-foreground">原采购单 CG</dt><dd>{order.orderNumber}</dd></div>
            <div><dt className="text-muted-foreground">计划日期</dt><dd>{order.planDate || '待确认'}</dd></div>
            <div><dt className="text-muted-foreground">来源医院</dt><dd>{hospital}</dd></div>
            <div><dt className="text-muted-foreground">绑定企业</dt><dd>{supplierName}</dd></div>
            <div><dt className="text-muted-foreground">收货机构</dt><dd>{order.receivingOrganizationName || '待院方配置'}</dd></div>
            <div className="min-w-0"><dt className="text-muted-foreground">收货地址</dt><dd className="break-words">{order.receivingAddress || '待院方配置'}</dd></div>
            <div><dt className="text-muted-foreground">原采购明细</dt><dd>{detail.data?.totalItems} 条</dd></div>
            <div><dt className="text-muted-foreground">原单金额</dt><dd>{amount === '待确认' ? amount : `人民币 ${amount}`}</dd></div>
            <div><dt className="text-muted-foreground">接单与履约状态</dt>
              <dd>{workspaceDetail ? <Badge variant={order.decision === 'REJECTED' ? 'destructive' : 'secondary'}>{status}</Badge> : status}</dd>
            </div>
            {order.reason && <div><dt className="text-muted-foreground">供应商回复原因</dt><dd className="break-words">{order.reason}</dd></div>}
          </dl>
          {order.trackingNumber && <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-muted-foreground">物流单号</dt><dd>{order.trackingNumber}</dd></div>
            {order.carrier && <div><dt className="text-muted-foreground">承运商</dt><dd>{order.carrier}</dd></div>}
            {order.shippedAt && <div><dt className="text-muted-foreground">发货时间</dt><dd>{order.shippedAt.slice(0, 16).replace('T', ' ')}</dd></div>}
            {order.arrivedAt && <div><dt className="text-muted-foreground">院方确认到货时间</dt><dd>{order.arrivedAt.slice(0, 16).replace('T', ' ')}</dd></div>}
          </dl>}
          {inlineActions}
          {workspaceDetail && (openSupplyButton || (!waitingForReply && !replyUnknown && order.decision !== 'REJECTED')) &&
            <div className="flex flex-wrap items-center gap-2">
              {!waitingForReply && !replyUnknown && order.decision !== 'REJECTED' &&
                <PurchaseAcceptance scope={scope} base={base} id={id} inDialog />}
              {openSupplyButton}
            </div>}
          <form aria-label="采购明细查询" className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault();
            if (busy || items.isFetching || !supportsSearch) return;
            const next = keywordDraft.trim();
            if (keyword === next && page === 0) void items.refetch();
            setPage(0);
            setKeyword(next);
          }}>
            <label className="min-w-48 flex-1 space-y-1 text-sm sm:flex-none">药品名称或编码
              <Input value={keywordDraft} onChange={event => setKeywordDraft(event.target.value)} maxLength={200}
                placeholder="原采购药品编码、院内编码或名称" disabled={busy || !supportsSearch} />
            </label>
            <Button type="submit" disabled={busy || items.isFetching || !supportsSearch}>查询药品</Button>
            <Button type="button" variant="outline" disabled={busy || (!keyword && !keywordDraft)} onClick={() => {
              setKeywordDraft('');
              setPage(0);
              setKeyword('');
            }}>清空搜索</Button>
            <Button type="button" variant="outline" disabled={busy || refreshing || items.isFetching} onClick={refreshDetail}>刷新采购单</Button>
          </form>
          {!supportsSearch && <p className="text-sm">院方服务升级后可按药品编码和名称搜索。</p>}
          {items.isFetching && <p role="status" className="text-sm">正在查询采购单明细…</p>}
          {!firstUnfilteredPage && items.isError && <p role="alert" className="text-sm text-destructive">{items.error.message}</p>}
          {matches && <>
            {matches.items.length === 0 ? <p className="text-sm">{keyword ? '当前条件下没有匹配药品' : '当前采购单没有药品明细'}</p>
              : <div className={workspaceDetail ? "overflow-auto rounded-md border [&>[data-slot=table-container]]:overflow-visible" : "max-h-[42dvh] overflow-auto rounded-md border [&>[data-slot=table-container]]:overflow-visible"}>
                <Table aria-label="原采购明细">
                <TableHeader className="sticky top-0 z-10 bg-background"><TableRow>{itemColumns.map(label => <TableHead key={label} scope="col">{label}</TableHead>)}</TableRow></TableHeader>
                <TableBody>{matches.items.map(item => <TableRow key={item.id}>
                  <TableCell>{item.drugCode || '—'}</TableCell>
                  <TableCell>{item.hospitalDrugCode || '—'}</TableCell>
                  <TableCell>{item.drugName}</TableCell>
                  <TableCell>{item.spec || '—'}</TableCell>
                  <TableCell>{item.unit || '待确认'}</TableCell>
                  <TableCell className="tabular-nums">{purchaseDecimal(item.quantity)}</TableCell>
                  <TableCell className="tabular-nums">{purchaseDecimal(item.unitPrice)}</TableCell>
                  <TableCell className="tabular-nums">{purchaseDecimal(item.amount)}</TableCell>
                  <TableCell>{item.batchRequirement || '—'}</TableCell>
                  <TableCell>{item.expiryRequirement || '—'}</TableCell>
                </TableRow>)}</TableBody>
                </Table>
              </div>}
            {!workspaceDetail && <nav aria-label="采购明细分页" className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <p role="status"><span>{keyword ? '匹配' : '原采购明细共'} {matches.totalItems} 条</span>
                {(matches.totalItems > pageSize || page > 0) && <>，<span>第 {page + 1} 页</span></>}
              </p>
              {(matches.totalItems > pageSize || page > 0) && <div className="flex gap-2">
                <Button variant="outline" disabled={!page || busy} onClick={() => setPage(current => current - 1)}>明细上一页</Button>
                <Button variant="outline" disabled={(page + 1) * pageSize >= matches.totalItems || busy} onClick={() => setPage(current => current + 1)}>明细下一页</Button>
              </div>}
            </nav>}
          </>}
          {!workspaceDetail && !waitingForReply && <PurchaseAcceptance scope={scope} base={base} id={id} />}
        </>}
      </div>
  </>;
  const actions = order && (waitingForReply || replyUnknown || actionError || action || confirmed && (supply.isFetching || supply.isError)
    || legacy || tree?.source.unavailableReason && !tree.source.canCreate || canCreateDraft || !workspaceDetail && openSupplyButton) &&
      <div className={workspaceDetail ? "space-y-2 text-sm" : "max-h-[30dvh] shrink-0 space-y-2 overflow-y-auto border-t pt-3 text-sm"}>
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        {action === 'reply' && <p role="status">正在核实接单结果</p>}
        {action === 'create' && <p role="status">正在生成供货草稿…</p>}
        {waitingForReply && !canReply && <p>接单或拒绝需「药品采购单回复」权限。</p>}
        {waitingForReply && canReply && <>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || refreshing || rejecting} onClick={() => void runAction('reply', async () => {
              if (!canShip) return reply('CONFIRMED');
              const result = await acceptAndCreateSupplyTree(supplyBase);
              onChanged();
              void client.invalidateQueries({ queryKey: [...scope, 'detail', id] });
              if (mounted.current) openCreatedDraft(result.supplyTree, result.replyState);
            })}>确认接单</Button>
            <Button variant="outline" disabled={busy || refreshing} onClick={() => setRejecting(current => !current)}>{rejecting ? '取消拒绝' : '拒绝接单'}</Button>
          </div>
          {rejecting && <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            const rejectionReason = reason.trim();
            if (!rejectionReason || refreshing) return;
            void runAction('rejection', async () => {
              const accepted = await confirm({ title: '确认拒绝接单', description: '拒绝后原采购单结束本次供应商履约，请核对拒绝原因。',
                confirmText: '确认拒绝', destructive: true });
              if (accepted && mounted.current) {
                setAction('reply');
                await reply('REJECTED', rejectionReason);
              }
            });
          }}>
            <label className="block space-y-1">拒绝原因
              <Textarea required maxLength={300} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} />
            </label>
            <Button variant="destructive" type="submit" disabled={!reason.trim() || busy || refreshing}>提交拒绝</Button>
          </form>}
        </>}
        {confirmed && supply.isFetching && <p role="status">正在核对供货单…</p>}
        {confirmed && supply.isError && <p role="alert" className="text-destructive">{supply.error.message}</p>}
        {replyUnknown && <p role="status">接单结果待核实，供货草稿已保留。可打开供货单继续核对。</p>}
        {legacy && <p>历史整单流程</p>}
        {tree?.source.unavailableReason && !tree.source.canCreate && <p>{tree.source.unavailableReason}</p>}
        {!workspaceDetail && openSupplyButton}
        {canCreateDraft && (canShip ? <Button disabled={busy || refreshing} onClick={() => void runAction('create', async () => {
          const created = await createSupplyTree(supplyBase);
          onChanged();
          if (mounted.current) openCreatedDraft(created, 'CONFIRMED');
        })}>生成供货草稿</Button> : <p>生成供货草稿需「药品采购单发货」权限。</p>)}
      </div>;
  return <Dialog open onOpenChange={open => {
    if (!open && !actionInFlight.current) onClose();
  }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-3 overflow-hidden p-4 sm:max-w-6xl sm:p-5" onCloseAutoFocus={event => {
      event.preventDefault();
      if (!openingSupply.current) {
        const target = getTrigger?.() ?? returnFocus.current;
        if (target?.isConnected) target.focus();
      }
    }}>
      <DialogHeader className="pr-6">
        <DialogTitle>{order ? `${order.orderNumber} 采购计划详情` : '采购计划详情'}</DialogTitle>
        <DialogDescription className="sr-only">查看院方发送的原采购计划、药品明细和接单结果。</DialogDescription>
      </DialogHeader>
      {renderContent(workspaceDetail ? actions : undefined)}
      {!workspaceDetail && actions}
      {workspaceDetail && matches && <ProcurementPagination label="采购明细分页" currentPage={page} pageSize={pageSize}
        total={matches.totalItems} onPageChange={setPage} busy={busy} previousLabel="明细上一页" nextLabel="明细下一页"
        summary={<span role="status">{keyword ? '匹配' : '原采购明细共'} {matches.totalItems} 条，第 {page + 1} 页</span>} />}
      <div className="flex justify-end gap-2">
        {detail.isError && <Button variant="outline" onClick={refreshDetail}>重试查询</Button>}
        <Button variant="outline" disabled={busy} onClick={() => onClose()}>关闭采购单</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function PurchaseDetail({ scope, base, id, canReply, canShip, onClose, onChanged }: {
  scope: string[];
  base: string;
  id: DrugIdentifier;
  canReply: boolean;
  canShip: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [page, setPage] = useState(0);
  const { notify, confirm } = useFeedback();
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [shipping, setShipping] = useState(false);
  const [supplyActive,setSupplyActive] = useState(false);
  const [trackingNumber, setTrackingNumber] = useState('');
  const [carrier, setCarrier] = useState('');
  const detail = useQuery({
    queryKey: [...scope, 'detail', id, page], staleTime: 0,
    queryFn: ({ signal }) => readPurchaseDetail(base, page, signal),
  });
  const reply = useMutation({
    mutationFn: (decision: Decision) => decidePurchase(base, decision, reason),
    onSuccess: () => notify.success('采购单回复已保存'),
    onError: error => notify.error(error.message),
    onSettled: async () => { onChanged(); await detail.refetch(); },
  });
  const shipment = useMutation({
    mutationFn: () => shipPurchase(base, trackingNumber, carrier),
    onSuccess: () => notify.success('采购单发货已登记'),
    onError: error => notify.error(error.message),
    onSettled: async () => { onChanged(); await detail.refetch(); },
  });
  const saving = reply.isPending || shipment.isPending;
  const data = detail.isSuccess && !detail.isFetching ? detail.data : null;
  return <section className="space-y-3 rounded border p-3 text-sm" aria-label="院方采购单详情">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-medium">{data?.order.orderNumber ?? '院方采购单详情'}</h3>
      <Button variant="outline" disabled={detail.isFetching || saving} onClick={() => {
        onChanged();
        void detail.refetch();
      }}>刷新采购单</Button>
      <Button variant="outline" onClick={onClose}>关闭采购单</Button>
    </div>
    {detail.isFetching && <p role="status">正在查询采购单明细…</p>}
    {detail.isError && <p role="alert" className="text-red-700">{detail.error.message}</p>}
    {reply.isError && !data?.order.decision && <p role="alert" className="text-red-700">{reply.error.message}</p>}
    {shipment.isError && !data?.order.shippedAt && <p role="alert" className="text-red-700">{shipment.error.message}</p>}
    {data && <>
      <p role="status">{orderStatus(data.order)}{data.order.reason ? ' · ' + data.order.reason : ''}</p>
      <p>计划日期：{data.order.planDate || '待确认'}</p>
      <p>订单金额 人民币 {purchaseDecimal(data.order.totalAmount)}</p>
      {data.order.trackingNumber && <dl className="grid grid-cols-2 gap-2">
        <dt>物流单号</dt><dd>{data.order.trackingNumber}</dd>
        <dt>承运商</dt><dd>{data.order.carrier || '—'}</dd>
        {data.order.shippedAt && <><dt>发货时间</dt><dd>{data.order.shippedAt.slice(0, 16).replace('T', ' ')}</dd></>}
        {data.order.arrivedAt && <><dt>院方确认到货时间</dt><dd>{data.order.arrivedAt.slice(0, 16).replace('T', ' ')}</dd></>}
      </dl>}
      <div className="overflow-x-auto"><table className="w-full text-left">
        <thead><tr>{['院内编码', '药品', '规格', '数量', '单价', '批号要求', '效期要求'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{data.items.map(item => <tr key={item.id} className="border-t">
          <td className="p-2">{item.drugCode || '—'}</td><td className="p-2">{item.drugName}</td><td className="p-2">{item.spec || '—'}</td>
          <td className="p-2">{item.quantity} {item.unit}</td><td className="p-2">{purchaseDecimal(item.unitPrice)}</td><td className="p-2">{item.batchRequirement || '—'}</td><td className="p-2">{item.expiryRequirement || '—'}</td>
        </tr>)}</tbody>
      </table></div>
      {data.totalItems > pageSize && <div className="flex gap-2">
        <Button variant="outline" disabled={page === 0 || saving} onClick={() => setPage(current => current - 1)}>明细上一页</Button>
        <Button variant="outline" disabled={(page + 1) * pageSize >= data.totalItems || saving} onClick={() => setPage(current => current + 1)}>明细下一页</Button>
      </div>}
      <PurchaseAcceptance scope={scope} base={base} id={id} />
      <DrugSupplyTree base={base} ownerKey={scope.join(':')} canWrite={canShip} onActiveChange={setSupplyActive} />
      {!supplyActive && data.order.decision === 'CONFIRMED' && data.order.logisticsStatus === 'CONFIRMED' && (canShip ? <div className="space-y-2">
        <Button variant="outline" disabled={saving} onClick={() => setShipping(value => !value)}>{shipping ? '取消填写发货' : '登记发货'}</Button>
        {shipping && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          if (trackingNumber.trim() && !saving) shipment.mutate();
        }}>
          <label className="block">物流单号<input required maxLength={64} className="block w-full rounded border p-2" value={trackingNumber}
            disabled={saving} onChange={event => setTrackingNumber(event.target.value)} /></label>
          <label className="block">承运商<input maxLength={64} className="block w-full rounded border p-2" value={carrier}
            disabled={saving} onChange={event => setCarrier(event.target.value)} /></label>
          <Button type="submit" disabled={!trackingNumber.trim() || saving}>确认发货</Button>
        </form>}
      </div> : <p>登记发货需「药品采购单发货」权限。</p>)}
      {canReply && !data.order.decision && data.order.logisticsStatus === 'SENT' && <div className="space-y-2">
        <div className="flex gap-2">
          <Button disabled={reply.isPending || rejecting} onClick={() => reply.mutate('CONFIRMED')}>确认接单</Button>
          <Button variant="outline" disabled={reply.isPending} onClick={() => setRejecting(value => !value)}>{rejecting ? '取消拒绝' : '拒绝接单'}</Button>
        </div>
        {rejecting && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          if (reason.trim() && !reply.isPending) void confirm({title:'确认拒绝接单',description:'拒绝后原采购单结束本次供应商履约，请核对拒绝原因。',confirmText:'确认拒绝',destructive:true}).then(accepted=>{if(accepted)reply.mutate('REJECTED');});
        }}>
          <label className="block">拒绝原因<textarea required maxLength={300} className="block w-full rounded border p-2"
            value={reason} onChange={event => setReason(event.target.value)} /></label>
          <Button variant="destructive" type="submit" disabled={!reason.trim() || reply.isPending}>提交拒绝</Button>
        </form>}
      </div>}
    </>}
  </section>;
}

type Acceptance = {
  receipt: { receiptNumber: string; status: string; confirmedAt: string | null; orderedQty: number;
    verifiedQty: number; receivedQty: number | null; rejectedQty: number | null;
    receiptCount?: number; pendingReceiptCount?: number; remainingQty?: number | null; fulfillmentComplete?: boolean; quantityIssue?: boolean } | null;
  items: { id: DrugIdentifier; drugCode: string | null; drugName: string; unit: string | null;
    batchNo: string | null; expiryDate: string | null; orderedQty: number; verifiedQty: number;
    receivedQty: number | null; rejectedQty: number | null; rejectionReasons: string[]; moreRejectionReasons: boolean;
    receiptNumber?: string; receiptStatus?: string; confirmedAt?: string | null }[];
  totalItems: number;
};

function PurchaseAcceptance({ scope, base, id, inDialog = false, orderNumber }: {
  scope: string[]; base: string; id: DrugIdentifier; inDialog?: boolean; orderNumber?: string;
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const result = useQuery({
    queryKey: [...scope, 'acceptance', id, page], enabled: open, staleTime: 0,
    queryFn: ({ signal }) => readPurchaseAcceptance<Acceptance>(base, page, signal),
  });
  const data = result.isSuccess && !result.isFetching ? result.data : null;
  const results = <>
      <Button variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>刷新验收结果</Button>
      {result.isFetching && <p role="status">正在查询院方验收结果…</p>}
      {result.isError && <p role="alert" className="text-red-700">{result.error.message}</p>}
      {data && (data.receipt ? <>
        <p>最近验收单号：{data.receipt.receiptNumber}{data.receipt.receiptCount !== undefined && ` · 共 ${data.receipt.receiptCount} 张验收单`}</p>
        <p role="status">{data.receipt.status === 'CONFIRMED' ? (typeof data.receipt.remainingQty === 'number' && data.receipt.remainingQty > 0 ? '院方已确认部分到货' : '院方已确认验收') : '院方正在验收，接收数量尚未确认'}</p>
        <p>应到 {data.receipt.orderedQty} · 已核验 {data.receipt.verifiedQty} · 实收 {data.receipt.receivedQty ?? '待确认'} · 拒收 {data.receipt.rejectedQty ?? '待确认'}</p>
        {data.receipt.remainingQty !== undefined && <p>原单待到货：{data.receipt.remainingQty ?? '待核对'}{Boolean(data.receipt.pendingReceiptCount) && ` · ${data.receipt.pendingReceiptCount} 张验收单待确认`}</p>}
        {data.receipt.quantityIssue && <p role="alert">累计验收数量异常，请联系院方核对。</p>}
        {typeof data.receipt.rejectedQty === 'number' && data.receipt.rejectedQty > 0 && <p>已拒收数量结束原单履约，补货须由院方重新创建采购单。</p>}
        {data.receipt.confirmedAt && <p>验收时间：{data.receipt.confirmedAt.slice(0, 16).replace('T', ' ')}</p>}
        <div className="overflow-x-auto"><table className="w-full text-left">
          <thead><tr>{['验收单 / 时间', '院内编码 / 药品', '批号 / 效期', '本次应到', '实收', '拒收', '拒收原因'].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{data.items.map(item => <tr key={item.id} className="border-t">
            <td className="p-2">{item.receiptNumber || data.receipt?.receiptNumber || '—'} / {item.confirmedAt?.slice(0, 16).replace('T', ' ') || (item.receiptStatus === 'CONFIRMED' ? '时间未记录' : '待确认')}</td>
            <td className="p-2">{item.drugCode || '—'} / {item.drugName}</td>
            <td className="p-2">{item.batchNo || '待核对'} / {item.expiryDate?.slice(0, 10) || '待核对'}</td>
            <td className="p-2">{item.orderedQty} {item.unit}</td>
            <td className="p-2">{item.receivedQty ?? '待确认'}</td><td className="p-2">{item.rejectedQty ?? '待确认'}</td>
            <td className="p-2">{item.rejectionReasons.join('；') || '—'}{item.moreRejectionReasons && '（更多原因请联系院方）'}</td>
          </tr>)}</tbody>
        </table></div>
        {data.totalItems > pageSize && <div className="flex gap-2">
          <Button variant="outline" disabled={page === 0} onClick={() => setPage(value => value - 1)}>验收上一页</Button>
          <Button variant="outline" disabled={(page + 1) * pageSize >= data.totalItems} onClick={() => setPage(value => value + 1)}>验收下一页</Button>
        </div>}
      </> : <p>院方尚未生成验收单。</p>)}
    </>;
  if (inDialog) return <Dialog open={open} onOpenChange={next => {
    if (next) setPage(0);
    setOpen(next);
  }}>
    <Button variant="outline" size={orderNumber ? 'sm' : 'default'} asChild>
      <DialogTrigger>{orderNumber ? '查看验收结果' : '查看院方验收结果'}</DialogTrigger>
    </Button>
    <DialogContent className="flex max-h-[88dvh] flex-col overflow-hidden sm:max-w-5xl">
      <DialogHeader>
        <DialogTitle>{orderNumber ? `${orderNumber} 验收结果` : '院方验收结果'}</DialogTitle>
        <DialogDescription className="sr-only">查看本采购单的院方验收数量、批次和拒收原因。</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-2 overflow-y-auto">{results}</div>
    </DialogContent>
  </Dialog>;
  return <section className="space-y-2 rounded border p-3" aria-label="院方验收结果">
    <Button variant="outline" onClick={() => setOpen(value => !value)}>{open ? '收起验收结果' : '查看院方验收结果'}</Button>
    {open && results}
  </section>;
}
