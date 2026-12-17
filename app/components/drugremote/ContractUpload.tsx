import type {DrugIdentifier} from '../../services/drugCatalogFields';
import {createRequestId} from '../../lib/requestId';
import {fileSha256} from '../../lib/fileSha256';
import {useFeedback} from '../AppFeedback';
import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { lookupContractUpload, uploadContract } from '../../services/drugContractUploads';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
type Attempt = { key: string; fileName: string; contentType: string; size: number; sha256: string; expiryDate: string; returnDeadline?: string; nearExpiryMonths?: string; uncertain?: boolean };

export default function ContractUpload({ instance, drugId, ownerKey, canUpload, onUploaded }: {
  instance: string; drugId: DrugIdentifier; ownerKey: string; canUpload: boolean; onUploaded: () => void;
}) {
  const {notify}=useFeedback();
  const storageKey = `spd-contract-upload:${encodeURIComponent(ownerKey)}:${encodeURIComponent(instance)}:${drugId}`;
  const [attempt, setAttempt] = useState<Attempt | null>(() => { try { const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    return value && /^[A-Za-z0-9_-]{16,100}$/.test(value.key) && /^[a-f0-9]{64}$/.test(value.sha256) && typeof value.fileName === 'string' ? { ...value, uncertain: value.uncertain ?? true } : null;
  } catch { return null; } });
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState(attempt?.expiryDate ?? '');
  const [returnDeadline, setReturnDeadline] = useState(attempt?.returnDeadline ?? '');
  const [hasNearExpiryTerms, setHasNearExpiryTerms] = useState(Boolean(attempt?.nearExpiryMonths));
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [picker, setPicker] = useState(0);
  const preparation = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => preparation.current?.abort(), [canUpload, storageKey]);
  const sent = useMutation({ mutationFn: async (value: { attempt: Attempt; file: File; wasUncertain: boolean; controller: AbortController }) => {
    const signal = value.controller.signal;
    if (value.wasUncertain) {
      try {
        return await lookupContractUpload(instance, drugId, value.attempt.key, signal);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
    }
    signal.throwIfAborted();
    return uploadContract(instance, drugId, value.attempt.key, value.file, value.attempt.expiryDate, signal, value.attempt.returnDeadline, value.attempt.nearExpiryMonths);
  }, retry: false, onSuccess: value=>{if(value.accepted){notify.success('合同上传已受理，请查看附件及重新核验准入');onUploaded();}},
    onSettled: (_receipt, _error, request) => {
      if (preparation.current === request.controller) preparation.current = null;
    },
    onError: (value, request) => { if (value instanceof ApiError && [400, 403, 413].includes(value.status) && !request.wasUncertain) {
      const rejected = { ...request.attempt, uncertain: false }; setAttempt(rejected); try { sessionStorage.setItem(storageKey, JSON.stringify(rejected)); } catch { setError('请保留原上传号，会话状态未能保存。'); }
    } } });
  const lookup = useMutation({ mutationFn: () => lookupContractUpload(instance, drugId, attempt!.key), retry: false, onSuccess: onUploaded });
  const receipt = lookup.data?.accepted ? lookup.data : sent.data?.accepted ? sent.data : lookup.data ?? sent.data;
  const accepted = receipt?.accepted === true;
  const definiteFailure = attempt?.uncertain === false && !accepted;
  async function send(form: FormData) {
    const submittedExpiry = String(form.get("expiryDate") ?? expiry);
    const nearExpiryMonths = String(form.get('nearExpiryReturnMonths') ?? '');
    const submittedDeadline = String(form.get("returnDeadline") ?? returnDeadline);
    if (!file || preparation.current || !canUpload || sent.isPending || lookup.isPending || accepted) return;
    const controller = new AbortController();
    preparation.current = controller;
    let dispatched = false;
    setPreparing(true); setError('');
    try {
      if(!attempt&&!submittedExpiry)throw new Error('请填写合同有效期。');
      if (file.size === 0 || file.size > 10 * 1024 * 1024 || !['application/pdf', 'image/png', 'image/jpeg'].includes(file.type)) throw new Error('请选择不超过10MiB的PDF、PNG或JPEG文件。');
      const bytes = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const sha256 = fileSha256(bytes);
      if (controller.signal.aborted) return;
      if (attempt && (attempt.sha256 !== sha256 || attempt.fileName !== file.name || attempt.contentType !== file.type || attempt.size !== file.size))
        throw new Error('原上传结果未核实，只能选择同名、同类型且内容完全一致的原文件重试。');
      const value = attempt ?? { key: createRequestId(), fileName: file.name, contentType: file.type, size: file.size, sha256, expiryDate: submittedExpiry, returnDeadline: submittedDeadline, nearExpiryMonths };
      const pending = { ...value, uncertain: true };
      sessionStorage.setItem(storageKey, JSON.stringify(pending)); setAttempt(pending); lookup.reset();
      sent.mutate({ attempt: pending, file, wasUncertain: !!attempt?.uncertain, controller });
      dispatched = true;
    } catch (value) {
      if (!controller.signal.aborted) setError(value instanceof Error ? value.message : '无法准备上传；文件未发送。');
    } finally {
      if (!dispatched) preparation.current = null;
      setPreparing(false);
    }
  }
  function reset(keepInput: boolean) {
    if (preparation.current || sent.isPending || lookup.isPending) return;
    try {
      sessionStorage.removeItem(storageKey); setAttempt(null); sent.reset(); lookup.reset(); setError('');
      if (!keepInput) { setFile(null); setExpiry(''); setReturnDeadline(''); setHasNearExpiryTerms(false); setPicker(value => value + 1); }
    }
    catch { setError('无法清理会话记录，请检查浏览器存储设置。'); }
  }
  if (!canUpload && !attempt) return <p className="text-xs text-slate-500">合同上传需单独授权，药品资料提交权限不包含合同上传。</p>;
  return <form className="space-y-3 rounded border p-3" onSubmit={event => { event.preventDefault(); void send(new FormData(event.currentTarget)); }}>
    <h4 className="text-sm font-medium">上传自身合同附件</h4>
    <p className="text-xs text-slate-500">支持PDF、PNG、JPEG，最大10MiB。文件保存在SPD；上传附件不代表合同审批通过。</p>
    <label className="block space-y-1 text-sm"><span>合同文件</span><Input key={picker} type="file" accept="application/pdf,image/png,image/jpeg" disabled={!canUpload || preparing || sent.isPending || lookup.isPending || accepted}
      onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>
    <label className="block space-y-1 text-sm"><span>合同有效期</span><Input required name="expiryDate" type="date" value={expiry} disabled={!!attempt || preparing || sent.isPending || !canUpload} onChange={event => setExpiry(event.target.value)} /></label>
    <label className="block space-y-1 text-sm">
      <span>普通退换货截止日期</span>
      <Input name="returnDeadline" type="date" value={returnDeadline} disabled={!!attempt || preparing || sent.isPending || !canUpload}
        onChange={event => setReturnDeadline(event.target.value)} />
    </label>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={hasNearExpiryTerms} onChange={event => setHasNearExpiryTerms(event.target.checked)}
        disabled={!!attempt || preparing || sent.isPending || !canUpload} />
      合同约定可申请近效期退货
    </label>
    {hasNearExpiryTerms && <label className="block space-y-1 text-sm">
      <span>最迟于实物效期前几个月申请退货</span>
      <Input required name="nearExpiryReturnMonths" type="number" min={1} max={120} step={1}
        defaultValue={attempt?.nearExpiryMonths ?? '6'}
        disabled={!!attempt || preparing || sent.isPending || !canUpload} />
    </label>}
    {attempt && <div className="space-y-1 text-xs text-slate-500"><p className="break-all">原上传号：{attempt.key}</p><p>文件：{attempt.fileName}。{definiteFailure
      ? '本次上传已明确失败。修改文件或有效期后，下次上传将使用新上传号。'
      : '刷新后可先核实结果；重试需重新选择完全相同的原文件。'}</p></div>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    {sent.isError && !receipt && <p role="alert" className="text-sm text-red-600">{sent.error instanceof ApiError ? sent.error.message : '上传结果待核实，请按原上传号查询，勿重复新建。'}</p>}
    {lookup.isError && <p role="alert" className="text-sm text-red-600">{lookup.error instanceof ApiError && lookup.error.status === 404 ? '暂未查到上传结果，不能据此判定失败。请保留原上传号继续核实。' : lookup.error.message}</p>}
    {receipt && <p role="status" className="text-sm text-emerald-700">{receipt.accepted ? receipt.available ? 'SPD已保存合同并登记归属，可在附件列表下载。' : '原上传已登记，但合同记录当前不可用。' : '上传仍待核实。'}</p>}
    <div className="flex flex-wrap gap-2">
      {!accepted && <Button type="submit" disabled={!canUpload || !file || preparing || sent.isPending || lookup.isPending}>{preparing ? '校验文件中…' : sent.isPending ? '上传中…' : attempt ? '原号原文件重试' : '上传合同'}</Button>}
      {attempt && <Button type="button" variant="outline" disabled={preparing || sent.isPending || lookup.isPending} onClick={() => lookup.mutate()}>按原上传号核实</Button>}
      {accepted && <Button type="button" variant="outline" disabled={preparing || sent.isPending || lookup.isPending} onClick={() => reset(false)}>开始另一份上传</Button>}
      {canUpload && definiteFailure && <Button type="button" variant="outline" disabled={preparing || sent.isPending || lookup.isPending} onClick={() => reset(true)}>修改后重新上传</Button>}
    </div>
  </form>;
}
