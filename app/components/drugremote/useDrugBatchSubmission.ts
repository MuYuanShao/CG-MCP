import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { createRequestId } from '../../lib/requestId';
import { getDrugBatch, lookupSubmission, prepareDrugBatch, submitDrug, updateDrugBatch,
  type BatchPreviewRow, type DrugBatch, type DrugBatchRow, type SubmissionReceipt } from '../../services/drugSubmissions';

type Row = DrugBatchRow;
type State = Row['state'];

function isResolved(row: Row) {
  return row.state === 'accepted' || row.state === 'rejected' || row.state === 'cancelled';
}

function canCancelQueued(rows: Row[]) {
  return rows.some(isResolved) && rows.some(row => row.state === 'queued')
    && !rows.some(row => row.state === 'uncertain');
}

function restore(key: string): Row[] {
  const raw = sessionStorage.getItem(key);
  if (!raw) return [];
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 100 || !rows.every(row =>
    row && Number.isInteger(row.rowNumber) && /^[a-f0-9-]{36}$/.test(row.key)
    && typeof row.draft?.genericName === 'string'
    && ['queued', 'uncertain', 'accepted', 'rejected', 'cancelled'].includes(row.state))) {
    throw new Error('批次记录无法读取，请保留原提交号并在本人对接记录核实。');
  }
  if (new Set(rows.map(row => row.key)).size !== rows.length) throw new Error('批次提交号重复，请先核实原记录。');
  return rows;
}

export function useLegacyDrugBatch(instance: string, ownerKey: string, canSubmit: boolean) {
  const storageKey = `spd-drug-batch:${encodeURIComponent(ownerKey)}:${encodeURIComponent(instance)}`;
  const [restored] = useState(() => {
    try { return { rows: restore(storageKey), error: '' }; }
    catch (error) { return { rows: [], error: error instanceof Error ? error.message : '无法读取批次记录' }; }
  });
  const [rows, setRows] = useState(restored.rows);
  const rowsRef = useRef(rows);
  const [error, setError] = useState(restored.error);
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!canSubmit) active.current?.abort();
  }, [canSubmit]);

  function save(next: Row[]) {
    try {
      if (next.length) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch {
      throw new Error('无法保存批次进度，已暂停。请保留原提交号并核实。');
    }
    rowsRef.current = next;
    setRows(next);
  }

  function update(row: Row, state: State, message?: string) {
    save(rowsRef.current.map(item => item.key === row.key ? { ...item, state, message } : item));
  }

  function prepare(preview: BatchPreviewRow[]) {
    if (!canSubmit || active.current || rowsRef.current.length || restored.error) return;
    try {
      const next = preview.flatMap<Row>(row => row.draft && row.errors.length === 0
        ? [{ rowNumber: row.rowNumber, key: createRequestId(), draft: row.draft, state: 'queued' }] : []);
      if (next.length === 0 || next.length > 100) return;
      save(next);
      setError('');
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function run(lookupOnly = false) {
    if (active.current || restored.error || (!lookupOnly && !canSubmit)) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    setRunning(true);
    setError('');
    try {
      for (const row of rowsRef.current) {
        if (signal.aborted) return;
        if (isResolved(row)) continue;
        if (lookupOnly && row.state !== 'uncertain') continue;

        let receipt: SubmissionReceipt | undefined;
        if (row.state === 'uncertain') {
          try {
            receipt = await lookupSubmission(instance, row.key, signal);
            if (!receipt) throw new Error('SPD 回执格式无效，请保留原提交号。');
          } catch (cause) {
            if (signal.aborted) return;
            if (!(cause instanceof ApiError) || cause.status !== 404) throw cause;
            if (lookupOnly) {
              setError('暂未查到原号回执。该行仍待核实。');
              return;
            }
          }
        }
        if (signal.aborted) return;
        if (!receipt) {
          // 持久化待核实状态成功之后才允许网络写入。
          update(row, 'uncertain');
          try {
            receipt = await submitDrug(instance, row.key, row.draft, signal);
          } catch (cause) {
            if (signal.aborted) return;
            if (row.state === 'queued' && cause instanceof ApiError && [400, 413].includes(cause.status)) {
              update(row, 'rejected', cause.message);
              continue;
            }
            throw cause;
          }
        }
        if (signal.aborted) return;
        if (!receipt || receipt.accepted !== true || receipt.submissionKey !== row.key) {
          throw new Error('SPD 尚未确认该行受理。');
        }
        update(row, 'accepted');
        if (lookupOnly) return;
      }
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : '该行结果待核实，批次已暂停。');
    } finally {
      active.current = null;
      if (mounted.current) {
        setRunning(false);
        void queryClient.invalidateQueries({ queryKey: ['drug-submissions', instance, ownerKey] });
        void queryClient.invalidateQueries({ queryKey: ['drug-operations', instance, ownerKey] });
      }
    }
  }

  const complete = rows.length > 0 && rows.every(isResolved);
  const prepared = rows.length > 0 && rows.every(row => row.state === 'queued');
  function cancelQueued() {
    if (active.current || !canCancelQueued(rowsRef.current)) return;
    try {
      save(rowsRef.current.map(row => row.state === 'queued' ? { ...row, state: 'cancelled' } : row));
      setError('');
    } catch (cause) { setError((cause as Error).message); }
  }

  function clear() {
    if ((!complete && !prepared) || active.current) return;
    try { save([]); setError(''); } catch (cause) { setError((cause as Error).message); }
  }

  return { rows, running, error, complete, prepared, blocked: !!restored.error || (rows.length > 0 && !complete),
    canCancelQueued: !running && canCancelQueued(rows),
    prepare, run, pause: () => active.current?.abort(), clear, cancelQueued };
}

export function useDrugBatchSubmission(instance: string, ownerKey: string, canSubmit: boolean) {
  const legacy = useLegacyDrugBatch(instance, ownerKey, canSubmit);
  const hasLegacy = !!legacy.rows.length || !!legacy.error;
  const server = useServerDrugBatch(instance, ownerKey, canSubmit, !hasLegacy);
  return hasLegacy ? { ...legacy, legacy: true, busy: false, refresh: undefined,
    activity: legacy.running ? 'submitting' as const : 'idle' as const } : { ...server, legacy: false };
}

function useServerDrugBatch(instance: string, ownerKey: string, canSubmit: boolean, enabled: boolean) {
  const client = useQueryClient();
  const key = ['drug-submission-batch', instance, ownerKey];
  const active = useRef<AbortController | null>(null);
  const [activity, setActivity] = useState<'idle' | 'submitting' | 'updating' | 'refreshing'>('idle');
  const running = activity !== 'idle';
  const [error, setError] = useState('');
  const query = useQuery({
    queryKey: key, queryFn: ({ signal }) => getDrugBatch(instance, signal),
    enabled, retry: false, refetchInterval: enabled && !running ? 5000 : false,
  });
  const rows = query.isError ? [] : query.data?.rows ?? [];
  const busy = !query.isError && query.data?.busy === true;
  const complete = rows.length > 0 && rows.every(isResolved);
  const prepared = rows.length > 0 && rows.every(row => row.state === 'queued');

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!canSubmit || !enabled) active.current?.abort();
  }, [canSubmit, enabled]);

  async function operate(action: (signal: AbortSignal) => Promise<void>, submitting = false) {
    if (active.current || busy || !query.data || query.isError) return;
    const controller = new AbortController();
    active.current = controller;
    setActivity(submitting ? 'submitting' : 'updating');
    setError('');
    let resetAccess = false;
    try {
      await client.cancelQueries({ queryKey: key, exact: true });
      if (!controller.signal.aborted) await action(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
          resetAccess = true;
        }
        setError(cause instanceof ApiError && cause.status === 409
          ? '批次已在其他会话更新或正在处理。请核对刷新后的进度再操作。'
          : cause instanceof Error ? cause.message : '无法更新批次，请刷新进度。');
      }
    } finally {
      setActivity('refreshing');
      if (resetAccess) {
        await client.resetQueries({ queryKey: key, exact: true });
      } else {
        await client.invalidateQueries({ queryKey: key, exact: true });
      }
      active.current = null;
      setActivity('idle');
      void client.invalidateQueries({ queryKey: ['drug-submissions', instance, ownerKey] });
      void client.invalidateQueries({ queryKey: ['drug-operations', instance, ownerKey] });
    }
  }

  async function run(lookupOnly = false) {
    if (!lookupOnly && !canSubmit) return;
    let batch = query.data;
    await operate(async signal => {
      while (!signal.aborted && batch?.revision && !batch.busy) {
        const row = batch.rows.find(item => lookupOnly ? item.state === 'uncertain' : !isResolved(item));
        if (!row) return;
        const next: DrugBatch = await updateDrugBatch(instance, batch.revision, lookupOnly ? 'reconcile' : 'advance', signal);
        if (signal.aborted) return;
        client.setQueryData(key, next);
        const updated = next.rows.find(item => item.key === row.key);
        if (!updated || updated.state === 'uncertain' || lookupOnly) return;
        batch = next;
      }
    }, true);
  }

  function prepare(preview: BatchPreviewRow[]) {
    if (!canSubmit || rows.length) return;
    const drafts = preview.flatMap(row => row.draft && row.errors.length === 0
      ? [{ rowNumber: row.rowNumber, draft: row.draft }] : []);
    if (!drafts.length) return;
    void operate(async signal => {
      const next = await prepareDrugBatch(instance, drafts, signal);
      if (!signal.aborted) client.setQueryData(key, next);
    });
  }

  function change(action: 'cancel' | 'clear') {
    const revision = query.data?.revision;
    if (!revision) return;
    void operate(async signal => {
      const next = await updateDrugBatch(instance, revision, action, signal);
      if (!signal.aborted) client.setQueryData(key, next);
    });
  }

  return { rows, running, activity, busy, complete, prepared,
    error: error || query.error?.message || '',
    blocked: !query.data || query.isError || busy || running || (rows.length > 0 && !complete),
    canCancelQueued: !busy && !running && canCancelQueued(rows),
    prepare, run, pause: () => {
      if (activity !== 'submitting') return;
      active.current?.abort();
      setActivity('refreshing');
    },
    clear: () => change('clear'), cancelQueued: () => change('cancel'),
    refresh: () => {
      if (active.current) return;
      setError('');
      void query.refetch();
    } };
}
