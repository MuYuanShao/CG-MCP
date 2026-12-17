import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ApiError, requestJson } from '../../lib/api';
import { Button } from '../ui/button';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '../ui/table';
import type {DrugEditReceipt} from '../../services/unifiedDrugCatalog';
import DrugEditReceiptDetails from './DrugEditReceiptDetails';

type Operation = {
  id: string;
  requestKey: string;
  kind: 'SUBMISSION' | 'CONTRACT_UPLOAD' | 'EDIT';
  drugId: number | null;
  accepted: boolean;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
};
type Receipt = { accepted: boolean; businessStatus: string | null; available: boolean | null; editDetails?:DrugEditReceipt|null };
const businessLabels: Record<string, string> = {
  PENDING: '待审批', APPROVED: '审批通过，待纳入', REJECTED: '已驳回', IMPORTED: '已纳入目录', TEMPORARY_PROFILE: '临采档案',
};
function operationStatus(item: Operation) {
  if (item.accepted) return 'SPD 已受理';
  if (item.errorCode === 'SPD_SUBMISSION_400' || item.errorCode === 'SPD_SUBMISSION_413'
      || item.errorCode === 'SPD_CONTRACT_UPLOAD_400' || item.errorCode === 'SPD_CONTRACT_UPLOAD_413') {
    return 'SPD 已拒绝请求';
  }
  return '结果待核实';
}

export default function DrugOperations({ instance, ownerKey, embedded=false, active=true }: { instance: string; ownerKey: string; embedded?:boolean; active?:boolean }) {
  const [open, setOpen] = useState(false);
  const visible = embedded ? active : open;
  const [page, setPage] = useState(1);
  const base = `/spd-instances/${encodeURIComponent(instance)}/drug-operations`;
  const operations = useQuery({
    queryKey: ['drug-operations', instance, ownerKey, page],
    queryFn: async ({ signal }) => (await requestJson<{ items: Operation[]; hasMore: boolean }>(`${base}?page=${page}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })).data,
    enabled: visible,
    retry: false,
    staleTime: 0,
  });
  const reconcile = useMutation({
    mutationFn: async (id: string) => (await requestJson<Receipt>(`${base}/${encodeURIComponent(id)}/reconcile`, {
      method: 'POST', signal: AbortSignal.timeout(40000),
    })).data,
    onSuccess: async () => { await operations.refetch(); },
    retry: false,
  });
  const emptyLaterPage = visible && page > 1 && operations.isSuccess && !operations.isFetching && operations.data.items.length === 0;
  useEffect(() => {
    if (emptyLaterPage) setPage(1);
  }, [emptyLaterPage]);
  const ready = visible && operations.isSuccess && !operations.isFetching && !emptyLaterPage;
  function changePage(next: number) {
    reconcile.reset();
    setPage(next);
  }

  const content = <div className="space-y-3 text-sm">
      <p className="text-slate-500">提交或上传超时后，可按原请求号核实 SPD 回执。</p>
      <Button variant="outline" disabled={operations.isFetching || reconcile.isPending} onClick={() => {
        reconcile.reset();
        void operations.refetch();
      }}>刷新对接记录</Button>
      {(operations.isFetching || emptyLaterPage) && <p role="status">正在查询对接记录…</p>}
      {operations.isError && <p role="alert" className="text-red-600">{operations.error.message}</p>}
      <nav aria-label="对接记录分页" className="flex items-center gap-3">
        <Button variant="outline" disabled={page === 1 || reconcile.isPending || operations.isFetching || emptyLaterPage} onClick={() => changePage(page - 1)}>上一页对接记录</Button>
        <span>第 {page} 页</span>
        <Button variant="outline" disabled={!ready || !operations.data?.hasMore || reconcile.isPending} onClick={() => changePage(page + 1)}>下一页对接记录</Button>
      </nav>
      {ready && <div className="rounded-md border [&>div]:max-h-[60vh] [&>div]:overflow-auto"><Table aria-label="本人对接记录">
        <TableHeader className="sticky top-0 z-10 bg-muted"><TableRow>{['请求号','业务类型','受理状态','首次发送','最近更新','操作'].map(label=><TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{operations.data.items.map(item => <TableRow key={item.id}>
        <TableCell className="min-w-48 max-w-sm whitespace-normal"><p className="break-all font-mono text-xs">请求号 {item.requestKey}</p></TableCell>
        <TableCell>{item.kind === 'SUBMISSION' ? '药品资料提交' : item.kind==='EDIT'?'药品修改申请':`合同上传 · 药品 ${item.drugId}`}</TableCell>
        <TableCell className="max-w-xs whitespace-normal"><p>{operationStatus(item)}{item.errorCode && ` · 错误码 ${item.errorCode}`}</p></TableCell>
        <TableCell>{new Date(item.createdAt).toLocaleString()}</TableCell><TableCell>{new Date(item.updatedAt).toLocaleString()}</TableCell>
        <TableCell className="max-w-sm whitespace-normal"><Button variant="outline" disabled={reconcile.isPending} onClick={() => reconcile.mutate(item.id)}>核实 SPD 回执</Button>
        {reconcile.variables === item.id && reconcile.isPending && <p>正在核实…</p>}
        {reconcile.variables === item.id && reconcile.isError && <p role="alert" className="text-red-600">
          {reconcile.error instanceof ApiError && reconcile.error.status === 404
            ? '暂未查到可核实的回执，请保留原请求号，稍后再次查询。' : reconcile.error.message}
        </p>}
        {reconcile.variables === item.id && reconcile.data && <p role="status">
          {reconcile.data.accepted ? 'SPD 已确认受理' : '结果待核实'}
          {reconcile.data.businessStatus && ` · ${item.kind==='EDIT'&&reconcile.data.businessStatus==='APPROVED'?'审批通过，已更新原药品':businessLabels[reconcile.data.businessStatus] ?? reconcile.data.businessStatus}`}
          {reconcile.data.available !== null && ` · 合同附件${reconcile.data.available ? '可用' : '暂不可用'}`}
        </p>}
        {reconcile.variables===item.id&&reconcile.data?.editDetails&&<DrugEditReceiptDetails value={reconcile.data.editDetails}/>}
        </TableCell></TableRow>)}
        {operations.data.items.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">当前医院暂无本人对接记录。</TableCell></TableRow>}
        </TableBody></Table></div>}
    </div>;
  return embedded ? <section aria-label="本人对接记录">{content}</section> : <details className="rounded border bg-white p-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">本人对接记录</summary>{open && <div className="mt-3">{content}</div>}
  </details>;
}
