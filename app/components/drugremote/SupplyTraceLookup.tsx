import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listDrugInstances } from '../../services/drugRemote';
import { drugPurchaseBase } from '../../services/drugPurchases';
import { readSupplyOrders } from '../../services/drugSupplies';
import { requestJson } from '../../lib/api';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../ui/dialog';
import { Input } from '../ui/input';
import ProcurementPagination from './ProcurementPagination';

type TracePage = {
  task: { supplyNumber: string; source: string; state: string };
  total: number;
  content: { sequenceNo: number; drugName: string; batchNo: string; traceCode: string }[];
};

const taskStates: Record<string, string> = {
  VALIDATION_FAILED: '院方预校验失败，可从原草稿重试',
  ACQUIRED: '待正式提交',
  SUBMITTED: '已提交',
};

export default function SupplyTraceLookup({ ownerKey }: { ownerKey: string }) {
  const [hospital, setHospital] = useState('');
  const [id, setId] = useState('');
  const [keyword, setKeyword] = useState('');
  const [filter, setFilter] = useState({ keyword: '', page: 0 });
  const [tracePage, setTracePage] = useState(0);
  const [open, setOpen] = useState(false);
  const hospitals = useQuery({
    queryKey: ['drug-remote', 'instances', ownerKey],
    queryFn: ({ signal }) => listDrugInstances(signal),
  });
  const selected = hospital || (hospitals.data?.length === 1 ? hospitals.data[0]?.id ?? '' : '');
  const orders = useQuery({
    queryKey: ['drug-supply-orders', selected, ownerKey, filter.page, filter.keyword, ''],
    enabled: !!selected,
    queryFn: ({ signal }) => readSupplyOrders(drugPurchaseBase(selected), filter.page, filter.keyword, '', signal),
  });
  const order = orders.data?.content.find(row => row.nodeId === id);
  const results = useQuery({
    queryKey: ['supply-trace', ownerKey, selected, id, tracePage],
    enabled: open && !!selected && !!id,
    queryFn: async ({ signal }) => (await requestJson<TracePage>(
      '/spd-instances/' + encodeURIComponent(selected) + '/supply-trace/' + encodeURIComponent(id) + '?page=' + tracePage,
      { signal },
    )).data,
    retry: false,
  });

  const data = results.data;
  return <section className="space-y-4 rounded-lg border bg-card p-4" aria-label="追溯码查验">
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault();
      setId('');
      setFilter({ keyword: keyword.trim(), page: 0 });
    }}>
      <label className="grid gap-1 text-sm">医院
        <select className="h-9 rounded border bg-background px-2" value={selected}
          onChange={event => {
            setHospital(event.target.value);
            setId('');
            setKeyword('');
            setFilter({ keyword: '', page: 0 });
          }}>
          <option value="" disabled>请选择医院</option>
          {hospitals.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">供货单号或采购单号
        <Input value={keyword} maxLength={100} onChange={event => setKeyword(event.target.value)} />
      </label>
      <Button type="submit" variant="outline" disabled={!selected || orders.isFetching}>筛选供货单</Button>
    </form>
    {hospitals.isError && <p role="alert">{hospitals.error.message}</p>}
    {orders.isError && <p role="alert">{orders.error.message}</p>}
    {orders.isFetching && <p role="status">正在加载供货单…</p>}
    {selected && <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">供货单
        <select className="h-9 rounded border bg-background px-2" value={id}
          disabled={orders.isFetching || !orders.data?.content.length}
          onChange={event => setId(event.target.value)}>
          <option value="">请选择供货单</option>
          {orders.data?.content.map(row => <option key={row.nodeId} value={row.nodeId}>
            {row.supplyNumber} / {row.purchaseNumber}
          </option>)}
        </select>
      </label>
      <Dialog open={open} onOpenChange={next => {
        if (next) setTracePage(0);
        setOpen(next);
      }}>
        <DialogTrigger asChild><Button type="button" disabled={!order}>查看追溯码</Button></DialogTrigger>
        <DialogContent className="max-h-[85vh] w-[calc(100%-2rem)] overflow-y-auto sm:max-w-3xl">
          <DialogTitle>供货单 {order?.supplyNumber} · 追溯码查验</DialogTitle>
          <DialogDescription>原采购单 {order?.purchaseNumber}</DialogDescription>
          {results.isFetching && <p role="status">正在查询追溯码…</p>}
          {results.isError && <p role="alert">{results.error.message}</p>}
          {data && <>
            <p className="text-sm">
              来源：{data.task.source === 'LOCAL_TEST' ? '测试生成' : data.task.source}
              {' · 已取得 '}{data.total}{' 个 · '}{taskStates[data.task.state] ?? data.task.state}
            </p>
            {data.content.length === 0 ? <p>暂无追溯码明细</p> : <div className="overflow-auto">
              <table className="w-full text-left text-sm [&_td]:p-2 [&_th]:p-2">
                <thead><tr><th scope="col">序号</th><th scope="col">药品</th><th scope="col">批号</th><th scope="col">追溯码</th></tr></thead>
                <tbody>{data.content.map(row => <tr key={row.sequenceNo} className="border-t">
                  <td>{row.sequenceNo}</td><td>{row.drugName}</td><td>{row.batchNo}</td><td className="font-mono">{row.traceCode}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </>}
          {(data || tracePage > 0) && <div className="flex gap-2">
            <Button variant="outline" disabled={tracePage === 0} onClick={() => setTracePage(tracePage - 1)}>上一页</Button>
            <Button variant="outline" disabled={!data || (tracePage + 1) * 50 >= data.total}
              onClick={() => setTracePage(tracePage + 1)}>下一页</Button>
          </div>}
        </DialogContent>
      </Dialog>
    </div>}
    {orders.data && (orders.data.totalElements > 0 || filter.page > 0 ?
      <ProcurementPagination label="供货单分页" currentPage={filter.page} pageSize={orders.data.size}
        total={orders.data.totalElements} busy={orders.isFetching} previousLabel="上一页供货单" nextLabel="下一页供货单"
        summary={`共 ${orders.data.totalElements} 张供货单`} onPageChange={page => {
          setId('');
          setFilter({ ...filter, page });
        }} /> : <p className="text-sm">当前条件下没有供货单</p>)}
  </section>;
}
