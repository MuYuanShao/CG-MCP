import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DrugBatchPreview from './DrugBatchPreview';
import type { DrugBatchRow } from '../../services/drugSubmissions';

it('requires new confirmation when the server replaces the queued rows', () => {
  const client = new QueryClient();
  const cancelQueued = vi.fn();
  const draft = { genericName: 'TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 };
  const accepted: DrugBatchRow = { rowNumber: 2, key: 'accepted', draft, state: 'accepted' };
  const view = (key: string) => <QueryClientProvider client={client}>
    <DrugBatchPreview instance="hospital" ownerKey="owner" canApply={false} canSubmit onApply={vi.fn()} batch={{
      rows: [accepted, { rowNumber: 3, key, draft, state: 'queued' }],
      running: false, activity: 'idle', busy: false, complete: false, prepared: false, legacy: false,
      blocked: true, error: '', canCancelQueued: true, cancelQueued,
      prepare: vi.fn(), run: vi.fn(), pause: vi.fn(), clear: vi.fn(), refresh: vi.fn(),
    }} />
  </QueryClientProvider>;
  const { rerender } = render(view('queued-before-refresh'));
  fireEvent.click(screen.getByText('Excel 批量预检'));
  fireEvent.click(screen.getByRole('button', { name: '取消未发送行' }));
  expect(screen.getByRole('button', { name: '确认取消未发送行' })).toBeTruthy();
  rerender(view('queued-after-refresh'));
  expect(screen.queryByRole('button', { name: '确认取消未发送行' })).toBeNull();
  expect(cancelQueued).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消未发送行' }));
  fireEvent.click(screen.getByRole('button', { name: '确认取消未发送行' }));
  expect(cancelQueued).toHaveBeenCalledTimes(1);
});
