import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { requestJson } from '../../lib/api';
import DrugSupplyOrders from './DrugSupplyOrders';

vi.mock('../../lib/api', () => ({ requestJson: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('keeps ledger rows usable when older responses lack the readable parent and quantity fields', async () => {
  const legacyRow = {
    nodeId: 'legacy-leaf', parentId: 'parent-id', purchaseId: '9007199254740993',
    purchaseNumber: 'CG-001', supplyNumber: 'GH-001-A', documentState: 'ACCEPTED', supplierName: '绑定企业甲',
    inboundNumber: 'RK-001', inboundStatus: 'CONFIRMED', inboundCheckedAt: '2026-12-03T10:30:00Z',
    submittedAmount: '9007199254740993.01',
  };
  const onOpen = vi.fn();
  const onOpenPurchase = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const response = { data: { content: [legacyRow], totalElements: 1, page: 0, size: 20 } } as never;
  vi.mocked(requestJson).mockResolvedValue(response);

  const ledger = (active: boolean) => <QueryClientProvider client={client}>
    <DrugSupplyOrders instance="hospital" ownerKey="owner" active={active} onOpen={onOpen} onOpenPurchase={onOpenPurchase} />
  </QueryClientProvider>;
  const { rerender } = render(ledger(true));

  const supplyLink = await screen.findByRole('button', { name: legacyRow.supplyNumber });
  const pagination = within(screen.getByRole('navigation', { name: '供货单分页' }));
  expect(pagination.getByRole('button', { name: '第 1 页' }).getAttribute('aria-current')).toBe('page');
  expect(pagination.getByRole<HTMLButtonElement>('button', { name: '上一页' }).disabled).toBe(true);
  expect(pagination.getByRole<HTMLButtonElement>('button', { name: '下一页' }).disabled).toBe(true);
  const row = within(supplyLink.closest('tr')!);
  expect(row.getByText('父单号待核实')).toBeTruthy();
  expect(row.getByText('数量待核实')).toBeTruthy();
  expect(row.getByText('人民币 9,007,199,254,740,993.01')).toBeTruthy();
  expect(row.getByText('院方已受理')).toBeTruthy();
  expect(row.getByText('院方已确认验收')).toBeTruthy();
  expect(row.getByText('2026-12-03 10:30:00Z').getAttribute('datetime')).toBe('2026-12-03T10:30:00Z');
  const openWorkbench = row.getByRole('button', { name: '打开供货单工作台' });
  fireEvent.click(openWorkbench);
  fireEvent.click(row.getByRole('button', { name: legacyRow.purchaseNumber }));
  expect(onOpen).toHaveBeenCalledWith(legacyRow, openWorkbench);
  expect(onOpenPurchase).toHaveBeenCalledWith(legacyRow.purchaseId);
  expect(requestJson).toHaveBeenCalledTimes(1);

  rerender(ledger(false));
  let finishRefresh!: (value: never) => void;
  vi.mocked(requestJson).mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  rerender(ledger(true));
  await waitFor(() => expect(finishRefresh).toBeTypeOf('function'));
  expect(screen.getByRole('table', { name: '供货单台账列表', busy: true }).contains(openWorkbench)).toBe(true);
  await act(async () => { finishRefresh(response); });
  expect(screen.getByRole('button', { name: '打开供货单工作台' })).toBe(openWorkbench);
});
