import { useState, type ComponentProps } from 'react';
import { afterEach, afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { requestJson } from '../../lib/api';
import DrugPurchaseInbox from './DrugPurchaseInbox';

vi.mock('../../lib/api', async importOriginal => ({ ...await importOriginal<typeof import('../../lib/api')>(), requestJson: vi.fn() }));
const feedback=vi.hoisted(()=>({notify:{success:vi.fn(),error:vi.fn()},confirm:vi.fn(async()=>true)}));
vi.mock('../AppFeedback',()=>({useFeedback:()=>feedback}));
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterAll(() => {
  if (originalScrollIntoView) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
function inbox(content:unknown[],totalElements=content.length){return {queryContractVersion:1,content,totalElements,page:0,size:20,
 supplier:{id:'23',name:'本企业',creditCode:'TEST-ONLY'},summary:{orderCount:totalElements,quantities:[],amounts:[],unknownUnitRows:0,unknownMoneyOrders:0,missingPlanDateOrders:0},
 replyOptions:[],taxBasisOptions:[],currencyOptions:[],fulfillmentStatisticsAvailable:false};}

function showInbox(){
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  return render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="hospital" ownerKey="supplier" canReply initiallyExpanded /></QueryClientProvider>);
}

it('applies plan dates and literal order number together and keeps server totals across pages',async()=>{
  const order={id:'9007199254740993',orderNumber:'PO-EXACT',planDate:'2026-11-26',totalAmount:'0.10',currencyCode:'CNY',taxBasis:'TAX_INCLUDED',logisticsStatus:'SENT',decision:null};
  const payload={...inbox([order],21),taxBasisOptions:[{code:'TAX_INCLUDED',label:'含税'}],summary:{orderCount:21,quantities:[{unit:'盒',quantity:'42'},{unit:'支',quantity:'5'}],amounts:[{currencyCode:'CNY',taxBasis:'TAX_INCLUDED',amount:'999999999999.99'}],unknownUnitRows:1,unknownMoneyOrders:2,missingPlanDateOrders:3}};
  vi.mocked(requestJson).mockResolvedValue({data:payload} as never);showInbox();
  const summary=within(await screen.findByRole('region',{name:'全部筛选结果统计'}));expect(summary.getByText(/999,999,999,999.99/)).toBeTruthy();expect(summary.getByText(/42 盒；5 支/)).toBeTruthy();expect(summary.getByText(/2 张单据/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('采购单号'),{target:{value:'PO&exact'}});fireEvent.change(screen.getByLabelText('计划开始日期'),{target:{value:'2026-11-01'}});fireEvent.change(screen.getByLabelText('计划结束日期'),{target:{value:'2026-11-26'}});
  fireEvent.click(screen.getByRole('button',{name:'查询采购计划'}));
  await waitFor(()=>expect(vi.mocked(requestJson).mock.calls.some(([path])=>path.includes('keyword=PO%26exact')&&path.includes('planDateFrom=2026-11-01')&&path.includes('planDateUntil=2026-11-26'))).toBe(true));
  fireEvent.click(await screen.findByRole('button',{name:'订单下一页'}));await waitFor(()=>expect(vi.mocked(requestJson).mock.calls.some(([path])=>path.includes('page=1')&&path.includes('keyword=PO%26exact'))).toBe(true));
  expect(await screen.findByText('全部筛选结果：21 张采购单（当前选定医院）')).toBeTruthy();
});

it('rejects reversed dates without sending a broader query',async()=>{
  vi.mocked(requestJson).mockResolvedValue({data:inbox([])} as never);showInbox();await screen.findByText('当前条件下没有采购单');const before=vi.mocked(requestJson).mock.calls.length;
  fireEvent.change(screen.getByLabelText('计划开始日期'),{target:{value:'2026-11-27'}});fireEvent.change(screen.getByLabelText('计划结束日期'),{target:{value:'2026-11-26'}});fireEvent.click(screen.getByRole('button',{name:'查询采购计划'}));
  expect((await screen.findByRole('alert')).textContent).toContain('计划开始日期不得晚于结束日期');expect(vi.mocked(requestJson).mock.calls.length).toBe(before);
});

it('hides old summary and orders when refresh fails instead of showing incomplete totals',async()=>{
  vi.mocked(requestJson).mockResolvedValueOnce({data:inbox([{id:42,orderNumber:'PO-OLD',logisticsStatus:'SENT'}])} as never);showInbox();await screen.findByText('PO-OLD');
  vi.mocked(requestJson).mockRejectedValue(new Error('院方暂时不可用'));fireEvent.click(screen.getByRole('button',{name:'刷新院方订单'}));await screen.findByText('院方暂时不可用');expect(screen.queryByText('PO-OLD')).toBeNull();expect(screen.queryByRole('region',{name:'全部筛选结果统计'})).toBeNull();
});

it('explicitly reports old query versions without inventing statistics',async()=>{
  vi.mocked(requestJson).mockResolvedValue({data:{content:[],totalElements:0}} as never);showInbox();expect((await screen.findByRole('alert')).textContent).toContain('院方采购查询版本尚未更新');expect(screen.queryByText('当前没有院方发送的药品采购单。')).toBeNull();
});

it('cancelling the rejection confirmation leaves the hospital order untouched',async()=>{
  const order={id:'9007199254740993',orderNumber:'PO-CANCEL',logisticsStatus:'SENT',decision:null};feedback.confirm.mockResolvedValue(false);
  vi.mocked(requestJson).mockImplementation(async path=>({data:path.includes('/9007199254740993?')?{order,items:[],totalItems:0}:inbox([order])}) as never);showInbox();fireEvent.click(await screen.findByRole('button',{name:'查看明细'}));
  fireEvent.click(await screen.findByRole('button',{name:'拒绝接单'}));fireEvent.change(screen.getByLabelText('拒绝原因'),{target:{value:'测试取消'}});fireEvent.click(screen.getByRole('button',{name:'提交拒绝'}));
  await waitFor(()=>expect(feedback.confirm).toHaveBeenCalledWith(expect.objectContaining({title:'确认拒绝接单',destructive:true})));expect(vi.mocked(requestJson).mock.calls.every(([,options])=>options?.method!=='POST')).toBe(true);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.mocked(requestJson).mockReset(); feedback.confirm.mockResolvedValue(true); });

it.each(['SENT','CONFIRMED'])('acceptance entry only reads results for %s orders even with write permissions', async status => {
  const request=vi.mocked(requestJson);
  const order={id:42,orderNumber:'REAL-PO',logisticsStatus:status,decision:status==='CONFIRMED'?'CONFIRMED':null};
  request.mockImplementation(async path=>({data:path.includes('/42/acceptance?')?{receipt:null,items:[],totalItems:0}
      :{...inbox([order]),replyOptions:[{code:'CONFIRMED',label:'已接单'}]}}) as never);
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  const view = render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="supplier"
    canReply canShip acceptanceOnly /></QueryClientProvider>);
  const table = await screen.findByRole('table', { name: '院方验收结果列表' });
  expect(table.closest('details')).toBeNull();
  expect(view.container.querySelector('summary')).toBeNull();
  const form = within(screen.getByRole('form', { name: '验收结果筛选' }));
  fireEvent.change(form.getByLabelText('采购单号'), { target: { value: 'REAL-PO' } });
  fireEvent.change(form.getByLabelText('计划开始日期'), { target: { value: '2026-11-01' } });
  fireEvent.keyDown(form.getByRole('combobox', { name: '接单状态' }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name: '已接单' }));
  fireEvent.click(form.getByRole('button', { name: '查询验收结果' }));
  await waitFor(() => expect(request.mock.calls.some(([path]) => path.includes('/query?')
    && path.includes('keyword=REAL-PO') && path.includes('planDateFrom=2026-11-01') && path.includes('replyState=CONFIRMED'))).toBe(true));
  expect(request.mock.calls.every(([path]) => !path.includes('/acceptance?'))).toBe(true);
  const trigger = await screen.findByRole('button',{name:'查看验收结果'});
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name:'REAL-PO 验收结果' });
  await within(dialog).findByText('院方尚未生成验收单。');
  expect(screen.queryByRole('button',{name:'确认接单'})).toBeNull();
  expect(screen.queryByRole('button',{name:'登记发货'})).toBeNull();
  expect(request.mock.calls.every(([,options])=>options?.method!=='POST')).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name:'Close' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('shows the original order and sends the rejection reason', async () => {
  const order = { id: 42, orderNumber: 'TEST-PO', logisticsStatus: 'SENT', totalAmount: 20,
    decision: null as string | null, reason: null as string | null };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async (path, options) => {
    if (options?.method === 'POST') {
      const value = JSON.parse(String(options.body));
      order.decision = value.decision;
      order.reason = value.reason;
      order.logisticsStatus = 'CANCELLED';
      return { data: order } as never;
    }
    return { data: path.includes('/42?')
      ? { order, items: [{ id: 1, drugCode: 'YP00070', drugName: '联调药品', quantity: 2, unit: '盒', unitPrice: 10 }], totalItems: 1 }
      : inbox([order]) } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="supplier" canReply /></QueryClientProvider>);
  const toggle = view.container.querySelector('details')!;
  toggle.open = true;
  fireEvent(toggle, new Event('toggle'));
  fireEvent.click(await screen.findByRole('button', { name: '查看明细' }));
  const detail = within(await screen.findByRole('region', { name: '院方采购单详情' }));
  await detail.findByText('YP00070');
  fireEvent.click(detail.getByRole('button', { name: '拒绝接单' }));
  const submit = detail.getByRole<HTMLButtonElement>('button', { name: '提交拒绝' });
  expect(submit.disabled).toBe(true);
  fireEvent.change(detail.getByLabelText('拒绝原因'), { target: { value: '库存不足' } });
  fireEvent.click(submit);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/spd-instances/test/drug-purchase-orders/42/decision',
    { method: 'POST', body: JSON.stringify({ decision: 'REJECTED', reason: '库存不足' }) }));
  await detail.findByText('已拒绝 · 库存不足');
});

it('requires a tracking number and refreshes shipment and arrival on the original order', async () => {
  const order = { id: 42, orderNumber: 'TEST-PO', logisticsStatus: 'CONFIRMED', decision: 'CONFIRMED',
    trackingNumber: '', carrier: '', shippedAt: '', arrivedAt: '' };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async (path, options) => {
    if (options?.method === 'POST') {
      Object.assign(order, JSON.parse(String(options.body)), { logisticsStatus: 'SHIPPED', shippedAt: '2026-11-18 10:00:00' });
      return { data: order } as never;
    }
    return { data: path.includes('/42?')
      ? { order: { ...order }, items: [], totalItems: 0 }
      : inbox([{...order}]) } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="supplier"
    canReply={false} canShip /></QueryClientProvider>);
  const toggle = view.container.querySelector('details')!;
  toggle.open = true;
  fireEvent(toggle, new Event('toggle'));
  fireEvent.click(await screen.findByRole('button', { name: '查看明细' }));
  const detail = within(await screen.findByRole('region', { name: '院方采购单详情' }));
  fireEvent.click(await detail.findByRole('button', { name: '登记发货' }));
  const submit = detail.getByRole<HTMLButtonElement>('button', { name: '确认发货' });
  expect(submit.disabled).toBe(true);
  fireEvent.change(detail.getByLabelText('物流单号'), { target: { value: ' UAT-WAYBILL-01 ' } });
  fireEvent.change(detail.getByLabelText('承运商'), { target: { value: '测试承运商' } });
  fireEvent.click(submit);
  await detail.findByText('已发货');
  expect(request).toHaveBeenCalledWith('/spd-instances/test/drug-purchase-orders/42/shipment',
    { method: 'POST', body: JSON.stringify({ trackingNumber: 'UAT-WAYBILL-01', carrier: '测试承运商' }) });
  Object.assign(order, { logisticsStatus: 'DELIVERED', arrivedAt: '2026-11-18 11:23:00' });
  const list = within(screen.getByRole('table',{name:'院方采购计划列表'}));
  expect(list.getByText('已发货')).toBeTruthy();
  fireEvent.click(detail.getByRole('button', { name: '刷新采购单' }));
  await detail.findByText('院方已确认到货');
  expect(detail.getByText('2026-11-18 11:23')).toBeTruthy();
  await within(screen.getByRole('table',{name:'院方采购计划列表'})).findByText('院方已确认到货');
});

it('reads paged acceptance batches, rejection reasons and confirmed quantities with read permission', async () => {
  const order = { id: 42, orderNumber: 'TEST-PO', logisticsStatus: 'INBOUND_PARTIAL', decision: 'CONFIRMED' };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async path => {
    if (path.includes('/acceptance?')) return { data: {
      receipt: { receiptNumber: 'IN-TEST-PO', status: 'CONFIRMED', confirmedAt: '2026-11-19 11:00:00',
        orderedQty: 21, verifiedQty: 21, receivedQty: 20, rejectedQty: 1 },
      items: [{ id: 100, drugCode: 'YP00070', drugName: '联调药品', batchNo: path.includes('page=1') ? 'BATCH-B' : 'BATCH-A',
        expiryDate: '2029-11-19', orderedQty: 1, receivedQty: 0, rejectedQty: 1, rejectionReasons: ['实物破损'] }], totalItems: 21,
    } } as never;
    return { data: path.includes('/42?') ? { order, items: [], totalItems: 0 }
      : inbox([order]) } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="reader" canReply={false} /></QueryClientProvider>);
  const toggle = view.container.querySelector('details')!;
  toggle.open = true; fireEvent(toggle, new Event('toggle'));
  fireEvent.click(await screen.findByRole('button', { name: '查看明细' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看院方验收结果' }));
  const acceptance = within(screen.getByRole('region', { name: '院方验收结果' }));
  await acceptance.findByText('实物破损');
  expect(acceptance.getByText('应到 21 · 已核验 21 · 实收 20 · 拒收 1')).toBeTruthy();
  fireEvent.click(acceptance.getByRole('button', { name: '验收下一页' }));
  await acceptance.findByText('BATCH-B / 2029-11-19');
  expect(request).toHaveBeenCalledWith('/spd-instances/test/drug-purchase-orders/42/acceptance?page=1', expect.anything());
  request.mockRejectedValueOnce(new Error('院方暂时不可用'));
  fireEvent.click(acceptance.getByRole('button', { name: '刷新验收结果' }));
  await acceptance.findByRole('alert');
  expect(acceptance.queryByText('院方已确认验收')).toBeNull();
  expect(request.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true);
});

it('shows cumulative arrivals and keeps pending batches separate from closed rejections', async () => {
  const order = { id: 42, orderNumber: 'TEST-PO', logisticsStatus: 'PARTIALLY_RECEIVED', decision: 'CONFIRMED' };
  vi.mocked(requestJson).mockImplementation(async path => ({ data: path.includes('/acceptance?') ? {
    receipt: { receiptNumber: 'ARRIVAL-2', status: 'CONFIRMED', confirmedAt: '2026-11-19 11:00:00',
      orderedQty: 3, verifiedQty: 2, receivedQty: 1, rejectedQty: 1, remainingQty: 1, receiptCount: 2, pendingReceiptCount: 1 },
    items: [
      { id: 100, receiptNumber: 'ARRIVAL-1', receiptStatus: 'CONFIRMED', confirmedAt: '2026-11-19 11:00:00',
        drugName: '首批药品', orderedQty: 2, receivedQty: 1, rejectedQty: 1, rejectionReasons: ['实物破损'] },
      { id: 101, receiptNumber: 'ARRIVAL-2', receiptStatus: 'PENDING', confirmedAt: null,
        drugName: '后续药品', orderedQty: 1, receivedQty: null, rejectedQty: null, rejectionReasons: [] },
    ], totalItems: 2,
  } : path.includes('/42?') ? { order, items: [], totalItems: 0 } : inbox([order]) }) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="reader" canReply={false} /></QueryClientProvider>);
  const toggle = view.container.querySelector('details')!; toggle.open = true; fireEvent(toggle, new Event('toggle'));
  fireEvent.click(await screen.findByRole('button', { name: '查看明细' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看院方验收结果' }));
  const result = within(screen.getByRole('region', { name: '院方验收结果' }));
  await result.findByText('院方已确认部分到货');
  expect(result.getByText('应到 3 · 已核验 2 · 实收 1 · 拒收 1')).toBeTruthy();
  expect(result.getByText('原单待到货：1 · 1 张验收单待确认')).toBeTruthy();
  expect(result.getByText('已拒收数量结束原单履约，补货须由院方重新创建采购单。')).toBeTruthy();
  expect(result.getByText('ARRIVAL-1 / 2026-11-19 11:00')).toBeTruthy();
  expect(result.getByText('ARRIVAL-2 / 待确认')).toBeTruthy();
});

function showIntegrated(props: Partial<ComponentProps<typeof DrugPurchaseInbox>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><DrugPurchaseInbox instance="test" ownerKey="supplier" hospitalName="来源医院甲"
    initiallyExpanded canReply onOpenSupply={vi.fn()} {...props} /></QueryClientProvider>);
}

it('searches the original plan across pages and restores the master row on close', async () => {
  const order = { id: '9007199254740993', orderNumber: 'CG-DETAIL', planDate: '2026-11-26', logisticsStatus: 'SENT',
    totalAmount: '99999999999999.90', receivingOrganizationName: '中心库房', receivingAddress: '二楼', decision: null };
  const original = { id: 1, drugCode: 'ORDER-1', hospitalDrugCode: 'HOSPITAL-1', drugName: '原采购药品',
    quantity: 2, unit: '盒', unitPrice: '8.45', amount: '16.90', batchRequirement: '同一批次', expiryRequirement: '不少于一年' };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async path => {
    if (path.includes('/query?')) return { data: inbox([order], 21) } as never;
    const itemKeyword = new URLSearchParams(path.split('?')[1]).get('itemKeyword');
    return { data: { order, items: [original], totalItems: itemKeyword ? 1 : 21, itemSearchSupported: true } } as never;
  });
  showIntegrated();
  await screen.findByRole('button', { name: '订单下一页' });
  fireEvent.change(screen.getByLabelText('采购单号'), { target: { value: 'CG' } });
  fireEvent.click(screen.getByRole('button', { name: '查询采购计划' }));
  fireEvent.click(await screen.findByRole('button', { name: '订单下一页' }));
  const trigger = await screen.findByRole('button', { name: '查看明细' });
  fireEvent.click(trigger);
  const dialog = within(await screen.findByRole('dialog', { name: 'CG-DETAIL 采购计划详情' }));
  expect(dialog.getByText('来源医院甲')).toBeTruthy();
  expect(dialog.getByText('本企业')).toBeTruthy();
  expect(dialog.getByText('二楼')).toBeTruthy();
  expect(dialog.getByText('人民币 99,999,999,999,999.90')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: '明细下一页' }));
  await dialog.findByText('第 2 页');
  fireEvent.change(dialog.getByLabelText('药品名称或编码'), { target: { value: ' HOSPITAL-1 ' } });
  expect(request.mock.calls.some(([path]) => path.includes('itemKeyword'))).toBe(false);
  fireEvent.submit(dialog.getByRole('form', { name: '采购明细查询' }));
  await dialog.findByText('匹配 1 条');
  expect(dialog.getByText('ORDER-1')).toBeTruthy();
  expect(dialog.getByText('HOSPITAL-1')).toBeTruthy();
  expect(dialog.getByText('16.90')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/spd-instances/test/drug-purchase-orders/9007199254740993?page=0&itemKeyword=HOSPITAL-1', expect.anything());
  fireEvent.click(dialog.getByRole('button', { name: '清空搜索' }));
  await dialog.findByText('原采购明细共 21 条');
  fireEvent.click(dialog.getByRole('button', { name: '关闭采购单' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.getByText('共 21 张，第 2 页')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('采购单号').value).toBe('CG');
});

it.each([false, true])('keeps the retained draft accessible after an unknown reply (page=%s)', async detailAsPage => {
  const order = { id: '9', orderNumber: 'CG-UNKNOWN', logisticsStatus: 'SENT', decision: null };
  const tree = { rootId: 'draft', nodes: [], source: { canCreate: false, order: {} } };
  const request = vi.mocked(requestJson);
  let resolveReply: (value: never) => void = () => {};
  const pendingReply = new Promise<never>(resolve => { resolveReply = resolve; });
  request.mockImplementation(async (path, options) => {
    if (options?.method === 'POST') return pendingReply;
    return { data: path.includes('/query?') ? inbox([order]) : { order, items: [], totalItems: 0 } } as never;
  });
  const openSupply = vi.fn();
  showIntegrated({ detailAsPage, canShip: true, onOpenSupply: openSupply });
  fireEvent.click(await screen.findByRole('button', { name: detailAsPage ? '去接单' : '查看明细' }));
  const button = await screen.findByRole('button', { name: '确认接单' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByText('正在核实接单结果')).toBeTruthy();
  expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toEqual([
    ['/spd-instances/test/drug-purchase-orders/9/supply-tree/accept-and-create', { method: 'POST' }],
  ]);
  resolveReply({ data: { replyState: 'UNKNOWN', supplyTree: tree } } as never);
  await waitFor(() => expect(openSupply).toHaveBeenCalledWith('9', { nodeId: 'draft', tree, replyUnknown: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens a pending purchase in a dialog and restores the filter, page and focus on close', async () => {
  const order = { id: '8', orderNumber: 'CG-PAGE', logisticsStatus: 'SENT', decision: null };
  vi.mocked(requestJson).mockImplementation(async path => ({ data: path.includes('/query?')
    ? inbox([order], 21) : { order, items: [], totalItems: 0 } }) as never);
  showIntegrated({ detailAsPage: true, canShip: true });
  await screen.findByRole('button', { name: '去接单' });
  fireEvent.change(screen.getByLabelText('采购单号'), { target: { value: 'CG' } });
  fireEvent.click(screen.getByRole('button', { name: '查询采购计划' }));
  fireEvent.click(await screen.findByRole('button', { name: '订单下一页' }));
  const open = await screen.findByRole('button', { name: '去接单' });
  fireEvent.click(open);
  const detail = within(await screen.findByRole('dialog', { name: 'CG-PAGE 采购计划详情' }));
  expect(screen.queryByRole('region', { name: '采购计划单据详情' })).toBeNull();
  expect(await detail.findByRole('button', { name: '确认接单' })).toBeTruthy();
  fireEvent.click(detail.getByRole('button', { name: '关闭采购单' }));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('共 21 张，第 2 页')).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>('采购单号').value).toBe('CG');
  expect(document.activeElement).toBe(open);
});

it('puts supply and acceptance actions above the drug table and loads acceptance in a dialog', async () => {
  const order = { id: '7', orderNumber: 'CG-RECEIPT', logisticsStatus: 'CONFIRMED', decision: 'CONFIRMED' };
  const tree = { rootId: 'root', source: { canCreate: true, order: { supplierName: '本企业' } } };
  const entry = { id: '1', drugName: '采购药品', quantity: 1, unit: '盒', unitPrice: '2', amount: '2' };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async path => ({ data: path.endsWith('/supply-tree') ? tree
    : path.includes('/query?') ? inbox([order]) : path.includes('/acceptance?')
      ? {receipt:null,items:[],totalItems:0} : { order, items: [entry], totalItems: 21 } }) as never);
  showIntegrated({ detailAsPage: true, canShip: true });
  const view = await screen.findByRole('button', {name:'查看'});
  fireEvent.click(view);
  const detailDialog = await screen.findByRole('dialog', {name:'CG-RECEIPT 采购计划详情'});
  const detail = within(detailDialog);
  const supply = await detail.findByRole('button', {name:'打开供货单'});
  const acceptance = detail.getByRole('button', {name:'查看院方验收结果'});
  expect(acceptance.nextElementSibling).toBe(supply);
  const table = detail.getByRole('table', {name:'原采购明细'});
  expect(supply.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(acceptance.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(request.mock.calls.some(([path]) => path.includes('/acceptance?'))).toBe(false);
  fireEvent.click(acceptance);
  const dialog = within(await screen.findByRole('dialog', {name:'院方验收结果'}));
  expect(await dialog.findByText('院方尚未生成验收单。')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', {name:'Close'}));
  await waitFor(()=>expect(screen.queryByRole('dialog', {name:'院方验收结果'})).toBeNull());
  await waitFor(()=>expect(document.activeElement).toBe(acceptance));
  expect(detail.getByRole('table', {name:'原采购明细'})).toBe(table);
  expect(detail.getByRole('button', {name:'明细下一页'})).toBeTruthy();
  fireEvent.click(detail.getByRole('button', {name:'关闭采购单'}));
  await waitFor(()=>expect(document.activeElement).toBe(view));
});

it('creates one draft from the reply dialog and immediately hands off to its workbench', async () => {
  const order = { id: '9', orderNumber: 'CG-NEW', logisticsStatus: 'SENT', decision: null };
  const tree = { rootId: 'draft', nodes: [{id:'draft',number:'GH-NEW',state:'DRAFT',revision:1,header:{},lines:[],scope:{}}],
    source: { canCreate: true, order: {}, items: [], fileOptions: [], limits:{maxBatchRows:20,maxFileBytes:16384} } };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async path => {
    if (path.endsWith('/accept-and-create')) return { data: { replyState: 'CONFIRMED', supplyTree: tree } } as never;
    return { data: path.includes('/query?') ? inbox([order]) : { order, items: [], totalItems: 0 } } as never;
  });
  const openSupply = vi.fn();
  showIntegrated({ detailAsPage: true, canShip: true, onOpenSupply: openSupply });
  fireEvent.click(await screen.findByRole('button', { name: '去接单' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'CG-NEW 采购计划详情' }));
  fireEvent.click(await dialog.findByRole('button', { name: '确认接单' }));
  await waitFor(() => expect(openSupply).toHaveBeenCalledExactlyOnceWith('9', {
    nodeId:'draft', tree, replyUnknown:false, editDraft:true,
  }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(request.mock.calls.filter(([, options]) => options?.method === 'POST').map(([path]) => path)).toEqual([
    '/spd-instances/test/drug-purchase-orders/9/supply-tree/accept-and-create',
  ]);
});

it('opens a ledger purchase from a hidden plans tab and exposes existing supply to a reader', async () => {
  const order = { id: '7', orderNumber: 'CG-LEDGER', logisticsStatus: 'CONFIRMED', decision: 'CONFIRMED' };
  const tree = { rootId: 'root', source: { canCreate: true, order: { supplierName: '本企业' } } };
  const request = vi.mocked(requestJson);
  request.mockImplementation(async path => ({ data: path.endsWith('/supply-tree') ? tree
    : path.includes('/query?') ? inbox([order]) : { order, items: [], totalItems: 0 } }) as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const openSupply = vi.fn();
  function Ledger() {
    const [purchase, setPurchase] = useState<string | null>(null);
    return <>
      <button onClick={() => setPurchase('7')}>查看原采购单</button>
      <div hidden><DrugPurchaseInbox instance="test" ownerKey="supplier" canReply={false} requestedPurchase={purchase}
        onCloseRequestedPurchase={() => setPurchase(null)} onOpenSupply={openSupply} initiallyExpanded /></div>
    </>;
  }
  render(<QueryClientProvider client={client}><Ledger /></QueryClientProvider>);
  const origin = screen.getByRole('button', { name: '查看原采购单' });
  origin.focus();
  fireEvent.click(origin);
  const dialog = within(await screen.findByRole('dialog', { name: 'CG-LEDGER 采购计划详情' }));
  expect(await dialog.findByRole('button', { name: '打开供货单' })).toBeTruthy();
  expect(dialog.queryByRole('button', { name: '生成供货草稿' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: '关闭采购单' }));
  await waitFor(() => expect(document.activeElement).toBe(origin));
  fireEvent.click(origin);
  fireEvent.click(await screen.findByRole('button', { name: '打开供货单' }));
  await waitFor(() => expect(openSupply).toHaveBeenCalledWith('7', { nodeId: 'root', tree, replyUnknown: false }));
  expect(request.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true);
});
