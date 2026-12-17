import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import AppLayout from './AppLayout';
import type { ProcurementSection } from './ProcurementWorkspace';

vi.mock('./ui/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('./Dashboard', () => ({ default: () => null }));
vi.mock('./AiSearchDialog', () => ({ default: () => null }));
vi.mock('./PurchaseManagement', () => ({
  default: ({ tab }: { tab: string }) => <p>商品采购当前页 {tab}</p>,
}));
vi.mock('./ProcurementWorkspace', () => ({
  default: ({ section, onSectionChange, permissions, legacy }: {
    section: ProcurementSection;
    onSectionChange: (section: ProcurementSection) => void;
    permissions: string[];
    legacy: ReactNode;
  }) => {
    const [selectedOrder, setSelectedOrder] = useState('');
    if (!permissions.includes('drugs:read')) return legacy;
    return <>
      <p>药品采购当前页 {section} {selectedOrder}</p>
      <button onClick={() => { setSelectedOrder('GH-UAT'); onSectionChange('orders'); }}>模拟接单完成</button>
    </>;
  },
}));

let client: QueryClient;
function mount(permissions: string[]) {
  client = new QueryClient();
  render(<QueryClientProvider client={client}>
    <AppLayout authUser={{ username: 'testMCP', role: 'SUPPLIER', permissions }} onLogout={() => {}} />
  </QueryClientProvider>);
  return within(screen.getByRole('navigation'));
}

afterEach(() => { cleanup(); client.clear(); });

it('moves from plan to supply inside one procurement workspace and highlights the destination', () => {
  const nav = mount(['drugs:read']);
  expect(nav.queryByRole('button', { name: '药品资料申报' })).toBeNull();
  expect(nav.queryByRole('button', { name: '验收管理' })).toBeNull();
  fireEvent.click(nav.getByRole('button', { name: '采购计划' }));
  expect(nav.getByRole('button', { name: '采购计划' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '模拟接单完成' }));
  screen.getByText('药品采购当前页 orders GH-UAT');
  expect(nav.getByRole('button', { name: '供货单' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(nav.getByRole('button', { name: '验收结果' }));
  screen.getByText('药品采购当前页 acceptance GH-UAT');
  expect(nav.getByRole('button', { name: '验收结果' }).getAttribute('aria-current')).toBe('page');
});

it('keeps the goods plan and order entry points available to goods-only users', () => {
  const nav = mount(['purchaseOrders:confirm']);
  expect(nav.queryByRole('button', { name: '验收结果' })).toBeNull();
  fireEvent.click(nav.getByRole('button', { name: '采购计划' }));
  screen.getByText('商品采购当前页 plan');
  fireEvent.click(nav.getByRole('button', { name: '供货单' }));
  screen.getByText('商品采购当前页 order');
});
