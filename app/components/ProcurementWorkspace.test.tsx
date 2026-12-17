import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getDrugCapabilities, listDrugInstances } from '../services/drugRemote';
import ProcurementWorkspace, { type ProcurementSection } from './ProcurementWorkspace';
import AcceptanceManagement from './AcceptanceManagement';
vi.mock('../services/drugRemote', () => ({ getDrugCapabilities: vi.fn(), listDrugInstances: vi.fn() }));
vi.mock('./drugremote/DrugPurchaseInbox', () => ({ default: ({ instance, canReply, canShip, acceptanceOnly, detailAsPage, onOpenSupply, listToolbar }: {
  instance: string; canReply: boolean; canShip: boolean; acceptanceOnly: boolean;
  detailAsPage?: boolean;
  onOpenSupply?: (id: string, options: {nodeId: string}) => void;
  listToolbar?: ReactNode;
}) => <div data-testid="inbox" data-acceptance-only={String(acceptanceOnly)}>{listToolbar}<p>订单 {instance} 接单{String(canReply)} 发货{String(canShip)}</p>
  {detailAsPage && <button data-purchase-id="41" onClick={() => onOpenSupply?.('41', {nodeId:'root'})}>打开供货单</button>}</div> }));
vi.mock('./drugremote/DrugSupplyOrders', () => ({
  default: ({onOpen,listToolbar}: {onOpen: (row: {purchaseId: string; nodeId: string}, trigger: HTMLButtonElement) => void; listToolbar?: ReactNode}) => <>
    {listToolbar}<button type="button" data-supply-node-id="exact-leaf">GH 子单编号</button>
    <button type="button" onClick={event => onOpen({purchaseId:'9007199254740993',nodeId:'exact-leaf'}, event.currentTarget)}>打开 GH 子单</button>
  </>,
}));
vi.mock('./drugremote/DrugSupplyTree', () => ({
  default: ({initialNodeId, base}: {initialNodeId?: string; base: string}) =>
    <p>供货单 {initialNodeId} · {base}</p>,
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
function mount(permissions = ['drugs:read','drugs:purchase:reply','drugs:purchase:ship'], acceptance = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}>{acceptance
    ? <AcceptanceManagement ownerKey="testMCP" permissions={permissions} />
    : <ProcurementWorkspace ownerKey="testMCP" permissions={permissions} legacy={<p>商品采购数据</p>} />}</QueryClientProvider>);
  return client;
}
it('selects the sole authorized hospital and opens its real drug purchase workflow', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{ id:'spd-z', name:'已授权药品医院' }]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  mount(); await screen.findByText('订单 spd-z 接单true 发货true');
  expect(screen.queryByText('商品采购数据')).toBeNull();
  expect(screen.getByRole('combobox', {name:'医院'}).textContent).toContain('已授权药品医院');
});
it('does not guess a hospital when multiple bindings exist', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{id:'a',name:'医院甲'},{id:'b',name:'医院乙'}]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  mount(['drugs:read']);
  const select = await screen.findByRole('combobox',{name:'医院'});
  expect(getDrugCapabilities).not.toHaveBeenCalled();
  const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype,'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype,'scrollIntoView',{configurable:true,value:vi.fn()});
  try {
    fireEvent.keyDown(select,{key:'ArrowDown'});
    fireEvent.keyDown(await screen.findByRole('option',{name:'医院乙'}),{key:'Enter'});
    await screen.findByText('订单 b 接单false 发货false');
  } finally {
    if (scrollIntoView) Object.defineProperty(HTMLElement.prototype,'scrollIntoView',scrollIntoView);
    else Reflect.deleteProperty(HTMLElement.prototype,'scrollIntoView');
  }
});
it('shows missing authorization without substituting legacy hospitals', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([]); mount();
  await screen.findByRole('alert'); expect(getDrugCapabilities).not.toHaveBeenCalled();
  expect(screen.queryByRole('combobox')).toBeNull();
});
it('removes orders if the remote hospital revokes read access', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{id:'a',name:'医院甲'}]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  const client=mount(); await screen.findByText('订单 a 接单true 发货true');
  let resolve!: (value: Awaited<ReturnType<typeof getDrugCapabilities>>) => void;
  vi.mocked(getDrugCapabilities).mockReturnValue(new Promise(done => {resolve=done;}));
  const pending=client.invalidateQueries({queryKey:['drug-remote','a','testMCP','capabilities']});
  await waitFor(()=>expect(client.isFetching()).toBe(1));
  expect(screen.getByText('订单 a 接单true 发货true')).toBeTruthy();
  resolve({read:false,submit:false,contractUpload:false,export:false}); await pending;
  await screen.findByRole('alert'); await waitFor(()=>expect(screen.queryByText('订单 a 接单true 发货true')).toBeNull());
});
it('preserves product purchasing for accounts with its existing permissions', async () => {
  mount(['purchasePlans:create']); await screen.findByText('商品采购数据');
  expect(listDrugInstances).not.toHaveBeenCalled();
});
it('uses real authorized hospitals for acceptance and never grants reply or shipment actions', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{id:'a',name:'医院甲'}]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  mount(['drugs:read','drugs:purchase:reply','drugs:purchase:ship'],true);
  await screen.findByText('订单 a 接单false 发货false');
  expect(screen.getByTestId('inbox').getAttribute('data-acceptance-only')).toBe('true');
  expect(screen.queryByText('YS20240001')).toBeNull();
});
it('does not read drug acceptance data for an account without drug access', async () => {
  mount(['acceptance:view'],true); await screen.findByRole('alert');
  expect(listDrugInstances).not.toHaveBeenCalled(); expect(getDrugCapabilities).not.toHaveBeenCalled();
});
it('opens the exact supply leaf and returns to the ledger tab', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{id:'a',name:'医院甲'}]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  mount();
  const orders = await screen.findByRole('tab',{name:'采购订单（供货单）'});
  expect(screen.queryByRole('button',{name:'打开 GH 子单'})).toBeNull();
  fireEvent.mouseDown(orders,{button:0,ctrlKey:false});
  fireEvent.click(await screen.findByRole('button',{name:'打开 GH 子单'}));
  expect(await screen.findByText(/供货单 exact-leaf.*\/a\/drug-purchase-orders\/9007199254740993/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'供货单工作台'})).toBeNull());
  expect(screen.getByRole('tab',{name:'采购订单（供货单）'}).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('button',{name:'打开 GH 子单'}));
});

it('opens the workbench over the current section without switching the hospital', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{id:'spd-z',name:'已授权药品医院'}]);
  vi.mocked(getDrugCapabilities).mockResolvedValue({read:true,submit:false,contractUpload:false,export:false});
  const permissions = ['drugs:read','drugs:purchase:reply','drugs:purchase:ship','purchasePlans:view'];
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  function SidebarWorkspace() {
    const [section,setSection] = useState<ProcurementSection>('plans');
    return <><output>{section}</output><ProcurementWorkspace ownerKey="testMCP" permissions={permissions}
      legacy={null} section={section} onSectionChange={setSection} /></>;
  }
  render(<QueryClientProvider client={client}><SidebarWorkspace /></QueryClientProvider>);
  const openSupply = await screen.findByRole('button',{name:'打开供货单'});
  const range = screen.getByRole('group',{name:'采购列表范围'});
  expect(range.contains(screen.getByRole('combobox',{name:'采购业务选择'}))).toBe(true);
  expect(range.contains(screen.getByRole('combobox',{name:'医院'}))).toBe(true);
  fireEvent.click(openSupply);
  await screen.findByRole('heading',{name:'供货单工作台'});
  expect(screen.getByText('plans')).toBeTruthy();
  expect(screen.queryByRole('combobox',{name:'医院'})).toBeNull();
  expect(screen.queryByRole('combobox',{name:'采购业务选择'})).toBeNull();
  expect(screen.getByText(/供货单 root.*\/spd-z\/drug-purchase-orders\/41/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  expect(screen.getByText('plans')).toBeTruthy();
  expect((await screen.findByRole('combobox',{name:'医院'})).textContent).toContain('已授权药品医院');
  expect(document.activeElement).toBe(openSupply);
});
