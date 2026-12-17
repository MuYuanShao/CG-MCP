import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listFrontendOperations } from '../services/operationLogs';
import { Button } from './ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

export default function OperationLogManagement({ ownerKey }: { ownerKey: string }) {
  const [page, setPage] = useState(1);
  const logs = useQuery({
    queryKey: ['operation-logs', ownerKey, page],
    queryFn: ({ signal }) => listFrontendOperations(page, signal),
  });
  const total = logs.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (logs.data?.size ?? 25)));
  useEffect(() => {
    if (logs.isSuccess && page > pages) setPage(pages);
  }, [logs.isSuccess, page, pages]);

  return <section className="space-y-5 p-6">
    <h1 className="text-2xl font-semibold">日志记录</h1>
    <div className="space-y-3 rounded-lg border border-border bg-background p-5">
      <div className="flex justify-end">
        <Button variant="outline" disabled={logs.isFetching} onClick={() => void logs.refetch()}>刷新日志</Button>
      </div>
      {logs.isPending && <p role="status">正在读取操作日志…</p>}
      {logs.isError && <p role="alert">日志读取失败：{logs.error.message}</p>}
      {logs.isSuccess && <>
        <Table>
          <TableHeader><TableRow>{['时间','操作人','模块','操作','说明','业务编号'].map(title =>
            <TableHead key={title}>{title}</TableHead>
          )}</TableRow></TableHeader>
          <TableBody>
            {logs.data.records.map(row => <TableRow key={row.id}>
              <TableCell>{row.createdTime?.replace('T',' ')}</TableCell>
              <TableCell>{row.operatorName || '—'}</TableCell>
              <TableCell>{row.moduleCode === 'HUNAN_SYNC' ? '招采目录同步' : row.moduleCode}</TableCell>
              <TableCell>{row.actionCode}</TableCell>
              <TableCell className="whitespace-normal break-words">{row.message}</TableCell>
              <TableCell>{row.businessId || '—'}</TableCell>
            </TableRow>)}
            {!logs.data.records.length && <TableRow><TableCell colSpan={6} className="text-center">暂无操作日志</TableCell></TableRow>}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>共 {total} 条</span>
          <nav className="flex items-center gap-2" aria-label="日志分页">
            <Button variant="outline" disabled={page <= 1 || logs.isFetching} onClick={() => setPage(page-1)}>上一页</Button>
            <span>第 {page} 页 / 共 {pages} 页</span>
            <Button variant="outline" disabled={page >= pages || logs.isFetching} onClick={() => setPage(page+1)}>下一页</Button>
          </nav>
        </div>
      </>}
    </div>
  </section>;
}
