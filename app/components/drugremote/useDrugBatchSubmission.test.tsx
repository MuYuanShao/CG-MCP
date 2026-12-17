import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';
import { ApiError } from '../../lib/api';
import { getDrugBatch, lookupSubmission, submitDrug, updateDrugBatch, type DrugBatch } from '../../services/drugSubmissions';
import { useDrugBatchSubmission, useLegacyDrugBatch } from './useDrugBatchSubmission';

vi.mock('../../services/drugSubmissions', () => ({
  getDrugBatch: vi.fn(), lookupSubmission: vi.fn(), submitDrug: vi.fn(), updateDrugBatch: vi.fn(),
}));
const preview = [2, 3].map(rowNumber => ({
  rowNumber, errors: [], draft: { genericName: 'TEST ' + rowNumber, specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 },
}));
const accepted = (key: string) => ({
  id: 'TEST', submissionKey: key, pendingId: 1, revision: 1, createdAt: '', genericName: 'TEST',
  businessStatus: 'PENDING', formalDrugId: null, accepted: true,
});

function mount() {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useLegacyDrugBatch('test-hospital', 'test-user', true), { wrapper });
}

beforeEach(() => { sessionStorage.clear(); vi.resetAllMocks(); });
afterEach(cleanup);

it.each([408, 429, 503])('preserves the original key and pauses remaining legacy rows after HTTP %i', async status => {
  const view = mount();
  act(() => view.result.current.prepare(preview));
  const keys = view.result.current.rows.map(row => row.key);
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('稍后核实', status));
  await act(() => view.result.current.run());
  expect(view.result.current.rows.map(row => row.state)).toEqual(['uncertain', 'queued']);
  expect(view.result.current.rows.map(row => row.key)).toEqual(keys);
  expect(view.result.current.complete).toBe(false);
  expect(submitDrug).toHaveBeenCalledTimes(1);
  view.unmount();
  const restored = mount();
  expect(restored.result.current.rows.map(row => row.key)).toEqual(keys);
  expect(restored.result.current.rows[0]?.state).toBe('uncertain');
});

it.each([403, 409])('locks the old snapshot until refresh after a %i and does not replay the operation', async status => {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const row = { rowNumber: 2, key: 'old-key', draft: preview[0]!.draft, state: 'queued' as const };
  const old = { revision: 'old-revision', busy: false, rows: [row] };
  const next = { revision: 'new-revision', busy: false, rows: [{ ...row, key: 'new-key' }] };
  let completeRefresh!: (value: DrugBatch) => void;
  const refresh = new Promise<DrugBatch>(resolve => { completeRefresh = resolve; });
  vi.mocked(getDrugBatch).mockResolvedValueOnce(old).mockReturnValueOnce(refresh);
  vi.mocked(updateDrugBatch).mockRejectedValueOnce(new ApiError('操作失败', status));

  const view = renderHook(() => useDrugBatchSubmission('hospital', 'owner', true), { wrapper });
  await waitFor(() => expect(view.result.current.rows[0]?.key).toBe('old-key'));
  let operation!: Promise<void>;
  act(() => { operation = view.result.current.run(); });
  await waitFor(() => expect(getDrugBatch).toHaveBeenCalledTimes(2));
  expect(view.result.current.running).toBe(true);
  expect(view.result.current.activity).toBe('refreshing');
  act(() => view.result.current.refresh?.());
  expect(getDrugBatch).toHaveBeenCalledTimes(2);
  if (status === 403) expect(view.result.current.rows).toEqual([]);
  await act(() => view.result.current.run());
  expect(updateDrugBatch).toHaveBeenCalledTimes(1);
  await act(async () => {
    completeRefresh(next);
    await operation;
  });
  await waitFor(() => expect(view.result.current.rows[0]?.key).toBe('new-key'));
  expect(view.result.current.running).toBe(false);
  expect(view.result.current.activity).toBe('idle');
  expect(updateDrugBatch).toHaveBeenCalledWith('hospital', 'old-revision', 'advance', expect.any(AbortSignal));
  expect(updateDrugBatch).toHaveBeenCalledTimes(1);
});

it('pauses the browser loop and keeps the server-owned in-flight row locked after refreshing', async () => {
  const client = new QueryClient();
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const row = { rowNumber: 2, key: 'same-key', draft: preview[0]!.draft, state: 'queued' as const };
  vi.mocked(getDrugBatch)
    .mockResolvedValueOnce({ revision: 'before', busy: false, rows: [row] })
    .mockResolvedValueOnce({ revision: 'claimed', busy: true, rows: [{ ...row, state: 'uncertain' }] });
  vi.mocked(updateDrugBatch).mockImplementation((_instance, _revision, _action, signal) =>
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));

  const view = renderHook(() => useDrugBatchSubmission('hospital', 'owner', true), { wrapper });
  await waitFor(() => expect(view.result.current.prepared).toBe(true));
  let operation!: Promise<void>;
  act(() => { operation = view.result.current.run(); });
  await waitFor(() => expect(updateDrugBatch).toHaveBeenCalledTimes(1));
  await act(async () => {
    view.result.current.pause();
    await operation;
  });
  await waitFor(() => expect(view.result.current.busy).toBe(true));
  expect(view.result.current.rows[0]?.key).toBe(row.key);
  expect(view.result.current.rows[0]?.state).toBe('uncertain');
  await act(() => view.result.current.run());
  expect(updateDrugBatch).toHaveBeenCalledTimes(1);
});

it('hides cached server drafts after access fails and restores the same keys on recovery', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const batch = { revision: 'version', busy: false, rows: [{
    rowNumber: 2, key: crypto.randomUUID(), draft: preview[0]!.draft, state: 'uncertain' as const,
  }] };
  vi.mocked(getDrugBatch).mockResolvedValue(batch);
  const view = renderHook(() => useDrugBatchSubmission('hospital', 'owner', true), { wrapper });
  await waitFor(() => expect(view.result.current.rows).toHaveLength(1));
  vi.mocked(getDrugBatch).mockRejectedValueOnce(new ApiError('授权已变化', 403));
  await act(async () => { await client.invalidateQueries({ queryKey: ['drug-submission-batch', 'hospital', 'owner'] }); });
  await waitFor(() => expect(view.result.current.error).toBe('授权已变化'));
  expect(view.result.current.rows).toEqual([]);
  expect(view.result.current.blocked).toBe(true);
  await act(async () => { await client.invalidateQueries({ queryKey: ['drug-submission-batch', 'hospital', 'owner'] }); });
  await waitFor(() => expect(view.result.current.rows[0]?.key).toBe(batch.rows[0]!.key));
});

it('pauses after the first ambiguous response and restores original keys after remount', async () => {
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('SPD result unknown', 503));
  const first = mount();
  act(() => first.result.current.prepare(preview));
  expect(submitDrug).not.toHaveBeenCalled();
  const firstKey = first.result.current.rows[0]!.key;
  const secondKey = first.result.current.rows[1]!.key;
  await act(() => first.result.current.run());
  expect(first.result.current.rows.map(row => row.state)).toEqual(['uncertain', 'queued']);
  expect(submitDrug).toHaveBeenCalledTimes(1);
  first.unmount();

  const next = mount();
  expect(next.result.current.rows.map(row => row.key)).toEqual([firstKey, secondKey]);
  vi.mocked(lookupSubmission).mockResolvedValue(accepted(firstKey));
  vi.mocked(submitDrug).mockResolvedValueOnce(accepted(secondKey));
  await act(() => next.result.current.run());
  expect(lookupSubmission).toHaveBeenCalledWith('test-hospital', firstKey, expect.any(AbortSignal));
  expect(vi.mocked(submitDrug).mock.calls.map(call => call[1])).toEqual([firstKey, secondKey]);
  expect(next.result.current.complete).toBe(true);
});

it('only resends the uncertain row after an explicit 404, with the stored key and draft', async () => {
  const view = mount();
  act(() => view.result.current.prepare([preview[0]!]));
  const row = view.result.current.rows[0]!;
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('SPD result unknown', 503));
  await act(() => view.result.current.run());
  vi.mocked(lookupSubmission).mockRejectedValueOnce(new ApiError('lookup unavailable', 503));
  await act(() => view.result.current.run());
  expect(submitDrug).toHaveBeenCalledTimes(1);
  vi.mocked(lookupSubmission).mockRejectedValueOnce(new ApiError('not found', 404));
  vi.mocked(submitDrug).mockResolvedValueOnce(accepted(row.key));
  await act(() => view.result.current.run());
  expect(vi.mocked(submitDrug).mock.calls[1]!.slice(0, 3)).toEqual(['test-hospital', row.key, row.draft]);
  expect(view.result.current.complete).toBe(true);
});

it('cancels only unsent rows after reconciliation and preserves receipts after remount', async () => {
  const view = mount();
  act(() => view.result.current.prepare(preview));
  const firstKey = view.result.current.rows[0]!.key;
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('SPD result unknown', 503));
  await act(() => view.result.current.run());

  expect(view.result.current.canCancelQueued).toBe(false);
  act(() => view.result.current.cancelQueued());
  expect(view.result.current.rows.map(row => row.state)).toEqual(['uncertain', 'queued']);

  vi.mocked(lookupSubmission).mockResolvedValueOnce(accepted(firstKey));
  await act(() => view.result.current.run(true));
  expect(view.result.current.canCancelQueued).toBe(true);
  act(() => view.result.current.cancelQueued());
  expect(view.result.current.blocked).toBe(false);
  expect(view.result.current.rows.map(row => row.state)).toEqual(['accepted', 'cancelled']);
  view.unmount();

  const restored = mount();
  expect(restored.result.current.complete).toBe(true);
  expect(restored.result.current.rows[0]!.key).toBe(firstKey);
  expect(restored.result.current.rows[1]!.state).toBe('cancelled');
  await act(() => restored.result.current.run());
  expect(submitDrug).toHaveBeenCalledTimes(1);
});
