import type {DrugIdentifier} from '../../services/drugCatalogFields';
import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {listDrugContracts,downloadDrugContract} from '../../services/drugContracts';
import { Button } from '../ui/button';
import ContractUpload from './ContractUpload';

export default function DrugContracts({ instance, drugId, ownerKey, canUpload, onUploaded }: {
  instance: string; drugId: DrugIdentifier; ownerKey: string; canUpload: boolean; onUploaded?: () => void;
}) {
  const base = `/spd-instances/${encodeURIComponent(instance)}/drugs/${drugId}/contracts`;
  const contracts = useQuery({
    queryKey: ['drug-remote', instance, 'contracts', drugId, ownerKey], retry: false, staleTime: 0,
    queryFn: ({signal})=>listDrugContracts(instance,drugId,signal),
  });
  const visibleContracts = contracts.isSuccess && !contracts.isFetching ? contracts.data : undefined;
  const [downloading, setDownloading] = useState<DrugIdentifier | null>(null);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), [base, ownerKey]);
  async function download(id: DrugIdentifier) {
    if (active.current || !visibleContracts?.some(contract => contract.id === id)) return;
    const controller = new AbortController();
    active.current = controller;
    const deadline = AbortSignal.timeout(120000);
    const signal = AbortSignal.any([controller.signal, deadline]);
    setDownloading(id); setError('');
    try {
      const file = await downloadDrugContract(instance,drugId,id,signal);
      signal.throwIfAborted();
      const url = URL.createObjectURL(file.blob); const link = document.createElement('a');
      link.href = url; link.download = file.fileName; document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (value) {
      if (!controller.signal.aborted) setError(deadline.aborted ? '合同下载超时，请重新下载。' : value instanceof Error ? value.message : '文件下载失败');
    } finally {
      active.current = null;
      setDownloading(null);
    }
  }
  return <section className="space-y-3 border-t pt-4"><h3 className="font-medium">自身合同附件</h3>
    <p className="text-xs text-slate-500">仅展示 SPD 已明确归属当前供应商、且药品访问仍获授权的合同。</p>
    <ContractUpload instance={instance} drugId={drugId} ownerKey={ownerKey} canUpload={canUpload} onUploaded={() => { void contracts.refetch(); onUploaded?.(); }} />
    {(contracts.isPending || contracts.isFetching) && <p className="text-sm">正在加载合同…</p>}
    {contracts.isError && <div role="alert" className="text-sm text-red-600"><p>{contracts.error.message}</p><Button variant="outline" disabled={contracts.isFetching} onClick={() => void contracts.refetch()}>重试读取合同</Button></div>}
    {visibleContracts?.length === 0 && <p className="text-sm text-slate-500">暂无已授权的合同附件；未明确归属的历史合同不会自动开放。</p>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {visibleContracts?.map(contract => <article key={contract.id} className="space-y-2 rounded border p-3 text-sm"><p className="break-all font-medium">{contract.fileName}</p>
      <p>合同编号：{contract.contractCode || '未维护'}；有效期：{contract.expiryDate || '未维护'}</p>
      <p>文件大小：{contract.fileSize == null ? '未知' : `${contract.fileSize} 字节`}</p>
      <p className="break-all">原文件SHA-256：{contract.fileSha256||'历史附件未留存摘要'}</p>
      <Button variant="outline" disabled={downloading !== null} onClick={() => void download(contract.id)}>{downloading === contract.id ? '下载中…' : '下载合同'}</Button>
    </article>)}
  </section>;
}
