import { useLayoutEffect, useRef, useState } from 'react';
import { requestBlob } from '../../lib/api';
import { Button } from '../ui/button';

export default function DrugExport({ instance, keyword, dosageForm, productCategory, disabled }: {
  instance: string; keyword: string; dosageForm: string; productCategory: string; disabled?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), [instance]);
  async function download() {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const deadline = AbortSignal.timeout(45000);
    const signal = AbortSignal.any([controller.signal, deadline]);
    setPending(true); setError('');
    try {
      const query = new URLSearchParams({ keyword, dosageForm, productCategory });
      const file = await requestBlob(`/spd-instances/${encodeURIComponent(instance)}/drugs/export?${query}`, signal);
      signal.throwIfAborted();
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement('a'); link.href = url; link.download = file.fileName;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (value) {
      if (!controller.signal.aborted) setError(deadline.aborted ? '目录导出超时，请稍后重试。' : value instanceof Error ? value.message : '目录导出失败，请稍后重试');
    } finally {
      active.current = null;
      setPending(false);
    }
  }
  return <div className="space-y-2"><Button variant="outline" disabled={disabled || pending} onClick={() => void download()}>{pending ? '正在导出…' : '导出授权目录'}</Button>
    <p className="text-xs text-slate-500">按当前已查询的筛选条件导出全部匹配目录，最多5000条；导出权限由两端分别授权。</p>
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </div>;
}
