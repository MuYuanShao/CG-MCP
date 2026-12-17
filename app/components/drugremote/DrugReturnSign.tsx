import { createRequestId } from '../../lib/requestId';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { signSupplierReturn } from '../../services/drugRemote';
import { Button } from '../ui/button';

export const returnSignKey = (instance: string, owner: string, id: number) => `spd-return-sign:${JSON.stringify([owner, instance, id])}`;
export function clearReturnSignKey(instance: string, owner: string, id: number) {
  try { sessionStorage.removeItem(returnSignKey(instance, owner, id)); } catch { /* 结果已经由院方确认，下次读取SIGNED时再次清理。 */ }
}
export default function DrugReturnSign({ instance, ownerKey, id, onSigned }: {
  instance: string; ownerKey: string; id: number; onSigned: () => Promise<void>;
}) {
  const storageKey = returnSignKey(instance, ownerKey, id);
  const [pendingKey, setPendingKey] = useState(() => {
    try { const value = sessionStorage.getItem(storageKey); return value && /^[A-Za-z0-9_-]{16,100}$/.test(value) ? value : ''; } catch { return ''; }
  });
  const [open, setOpen] = useState(false), [confirmed, setConfirmed] = useState(false);
  const sign = useMutation({ mutationFn: async () => {
    if (!confirmed) throw new Error('请先核对实际收到的品规和数量。');
    const key = pendingKey || createRequestId();
    // 先持久化原请求号，再发送；页面重载或响应丢失不能导致重新生成签收请求。
    try { sessionStorage.setItem(storageKey, key); } catch { throw new Error('无法保存签收请求，请检查浏览器存储权限后重试。'); }
    setPendingKey(key);
    return signSupplierReturn(instance, id, key);
  }, retry: false, onSuccess: async () => {
    clearReturnSignKey(instance, ownerKey, id); setPendingKey(''); setOpen(false); setConfirmed(false);
    await onSigned();
  } });
  const definiteError = !pendingKey || sign.error instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(sign.error.status);
  return <div className="space-y-3 rounded border p-4" aria-label="供应商退货签收">
    <p>请核对实际收到的品规和数量；存在差异时先联系院方核对。确认后按整单签收。</p>
    {pendingKey && <p role="status">存在待核实的签收请求。请先刷新退货详情；若仍未签收，可使用原请求重试。</p>}
    {!open && <Button onClick={() => { setOpen(true); sign.reset(); }}>{pendingKey ? '继续核实签收' : '签收退货'}</Button>}
    {open && <div className="space-y-3">
      <label className="flex items-center gap-2"><input type="checkbox" checked={confirmed} disabled={sign.isPending}
        onChange={event => setConfirmed(event.target.checked)} />我已核对实际收到的退货品规和数量</label>
      <Button disabled={!confirmed || sign.isPending} onClick={() => sign.mutate()}>{sign.isPending ? '签收确认中…' : pendingKey ? '重试原签收请求' : '确认签收'}</Button>
      <Button variant="outline" disabled={sign.isPending} onClick={() => { setOpen(false); setConfirmed(false); sign.reset(); }}>取消</Button>
    </div>}
    {sign.isError && <p role="alert" className="text-red-600">{definiteError ? sign.error.message : '签收结果待核实，请刷新退货详情；确认未签收后再用原请求重试。'}</p>}
  </div>;
}
