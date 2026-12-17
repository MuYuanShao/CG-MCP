import { createRequestId } from '../../lib/requestId';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { signSupplierReturnBatches, type ReturnBatchDecision, type SupplierReturnBatch } from '../../services/drugRemote';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Draft = { received: string; disputed: string; reason: string };
type Pending = { key: string; lines: ReturnBatchDecision[] };
const emptyDraft: Draft = { received: '', disputed: '', reason: '' };
const remaining = (line: SupplierReturnBatch) =>
  line.outboundQuantity - (line.receivedQuantity ?? 0) - (line.disputedQuantity ?? 0);

export default function DrugReturnBatchSign({instance,ownerKey,id,lines,onRecorded}: {
  instance:string;ownerKey:string;id:number;lines:SupplierReturnBatch[];onRecorded:(status:string)=>Promise<void>;
}) {
  const storageKey = `spd-return-batches:${JSON.stringify([ownerKey,instance,id])}`;
  const [pending,setPending] = useState<Pending|null>(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Pending|null;
      return value && typeof value.key === 'string' && Array.isArray(value.lines) ? value : null;
    } catch { return null; }
  });
  const [open,setOpen] = useState(!!pending);
  const [draft,setDraft] = useState<Record<number,Draft>>({});
  const [refuseRemaining,setRefuseRemaining] = useState(false);
  const [refusalReason,setRefusalReason] = useState('');
  const [error,setError] = useState('');
  const available = lines.filter(line => remaining(line) > 0);
  const clearPending = () => {
    try { sessionStorage.removeItem(storageKey); } catch { /* 原请求仍可用于核对已落库的记录。 */ }
    setPending(null);
  };
  const mutation = useMutation({
    mutationFn: (request:Pending) => signSupplierReturnBatches(instance,id,request.key,request.lines),
    retry:false,
    onSuccess: async receipt => {
      clearPending();
      setOpen(false);
      setDraft({});
      setRefuseRemaining(false);
      setRefusalReason('');
      await onRecorded(receipt.status);
    },
    onError: failure => {
      if (failure instanceof ApiError && [400,401,403,404,409,422].includes(failure.status)) {
        clearPending();
        setError(failure.message);
      } else {
        setError('本次登记结果待核实。可刷新详情，或用原请求重新核实。');
      }
    },
  });
  function submit() {
    setError('');
    if (pending) {
      mutation.mutate(pending);
      return;
    }
    const decisions: ReturnBatchDecision[] = [];
    for (const line of available) {
      const row = refuseRemaining
        ? {received:'0',disputed:String(remaining(line)),reason:refusalReason}
        : draft[line.id] ?? emptyDraft;
      const received = Number(row.received);
      const disputed = Number(row.disputed);
      const reason = row.reason.trim();
      if (!Number.isSafeInteger(received) || !Number.isSafeInteger(disputed) || received < 0
          || disputed < 0 || received + disputed > remaining(line) || (disputed > 0 && !reason)) {
        setError('请核对实收量和异常量，登记异常时须填写原因。');
        return;
      }
      if (received || disputed) decisions.push({
        batchLineId:line.id,receivedQuantity:received,disputedQuantity:disputed,...(reason ? {reason} : {}),
      });
    }
    if (!decisions.length) {
      setError('请填写至少一个批次的实收量或异常量。');
      return;
    }
    const request = {key:createRequestId(),lines:decisions};
    try {
      sessionStorage.setItem(storageKey,JSON.stringify(request));
    } catch {
      setError('无法保存本次签收请求，请检查浏览器存储权限。');
      return;
    }
    setPending(request);
    mutation.mutate(request);
  }
  if (!available.length && !pending) return null;
  if (!open) return <Button variant="outline" onClick={() => setOpen(true)}>分批签收或登记差异</Button>;
  return <form className="space-y-3 rounded border p-3" aria-label="分批签收或登记差异" onSubmit={event => {
    event.preventDefault();
    submit();
  }}>
    {pending ? <p role="status">本次登记已保留原请求。</p> : <>
      <Button type="button" variant="outline" onClick={() => setRefuseRemaining(current => !current)}>
        {refuseRemaining ? '返回按批填写' : '拒签全部待处理数量'}
      </Button>
      {refuseRemaining ? <label className="block">全部待处理数量的拒签原因
        <Input required maxLength={500} value={refusalReason} onChange={event => setRefusalReason(event.target.value)} />
      </label> : available.map(line => {
      const row = draft[line.id] ?? emptyDraft;
      const update = (field:keyof Draft,value:string) =>
        setDraft(current => ({...current,[line.id]:{...(current[line.id] ?? emptyDraft),[field]:value}}));
      return <fieldset key={line.id} className="grid gap-2 sm:grid-cols-[minmax(8rem,1fr)_minmax(8rem,1fr)_2fr]">
        <legend>{line.drugName} · {line.batchNo || '批号待核对'} · 待处理 {remaining(line)} {line.unit}</legend>
        <label>本次实收量<Input type="number" min={0} max={remaining(line)} step={1} value={row.received}
          onChange={event => update('received',event.target.value)} /></label>
        <label>本次异常量<Input type="number" min={0} max={remaining(line)} step={1} value={row.disputed}
          onChange={event => update('disputed',event.target.value)} /></label>
        <label>异常原因<Input maxLength={500} value={row.reason}
          onChange={event => update('reason',event.target.value)} /></label>
      </fieldset>;
      })}
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="flex gap-2">
      <Button type="submit" disabled={mutation.isPending}>{pending ? '用原请求核实' : '确认本次登记'}</Button>
      <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setOpen(false)}>关闭</Button>
    </div>
  </form>;
}
