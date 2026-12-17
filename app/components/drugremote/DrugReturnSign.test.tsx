import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { signSupplierReturn, signSupplierReturnBatches } from '../../services/drugRemote';
import DrugReturnSign, { returnSignKey } from './DrugReturnSign';
import DrugReturnBatchSign from './DrugReturnBatchSign';
vi.mock('../../services/drugRemote', () => ({ signSupplierReturn: vi.fn(), signSupplierReturnBatches: vi.fn() }));
beforeEach(() => {
  sessionStorage.clear();
  // 局域网 HTTP 页面仅提供 getRandomValues。
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
});
afterEach(() => { vi.unstubAllGlobals(); cleanup(); vi.resetAllMocks(); sessionStorage.clear(); });
function mount(onSigned = vi.fn().mockResolvedValue(undefined), owner = 'tenant1:testMCP', instance = 'hospital-a') {
  return { onSigned, ...render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    <DrugReturnSign instance={instance} ownerKey={owner} id={42} onSigned={onSigned} />
  </QueryClientProvider>) };
}
async function confirm() { fireEvent.click(await screen.findByRole('button', { name: '签收退货' }));fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button', { name: '确认签收' })); }
it('requires explicit physical confirmation and stores the key before posting', async () => {
  vi.mocked(signSupplierReturn).mockImplementation(async (_instance, _id, key) => {
    expect(sessionStorage.getItem(returnSignKey('hospital-a', 'tenant1:testMCP', 42))).toBe(key);
    return { accepted: true, returnId: 42, status: 'SIGNED', signedAt: '2026-11-20T15:00:00', requestKey: key };
  });
  const { onSigned } = mount();fireEvent.click(screen.getByRole('button', { name: '签收退货' }));
  expect((screen.getByRole('button', { name: '确认签收' }) as HTMLButtonElement).disabled).toBe(true);expect(signSupplierReturn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button', { name: '确认签收' }));await waitFor(() => expect(onSigned).toHaveBeenCalledTimes(1));
  expect(signSupplierReturn).toHaveBeenCalledTimes(1);expect(sessionStorage.getItem(returnSignKey('hospital-a', 'tenant1:testMCP', 42))).toBeNull();
});
it('retains an uncertain request across remounts and retries with the original key', async () => {
  vi.mocked(signSupplierReturn).mockRejectedValueOnce(new Error('response lost'));
  const first = mount();await confirm();await screen.findByRole('alert');const key = vi.mocked(signSupplierReturn).mock.calls[0]![2];
  expect(screen.getByRole('alert').textContent).toContain('签收结果待核实');first.unmount();
  vi.mocked(signSupplierReturn).mockResolvedValueOnce({ accepted: true, returnId: 42, status: 'SIGNED', signedAt: '2026-11-20T15:00:00', requestKey: key });
  const second = mount();fireEvent.click(screen.getByRole('button', { name: '继续核实签收' }));fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button', { name: '重试原签收请求' }));
  await waitFor(() => expect(second.onSigned).toHaveBeenCalledTimes(1));expect(vi.mocked(signSupplierReturn).mock.calls[1]![2]).toBe(key);
});
it('prevents repeated clicks while the request is in flight', async () => {
  vi.mocked(signSupplierReturn).mockImplementation(() => new Promise(() => {}));mount();await confirm();
  const pending = await screen.findByRole('button', { name: '签收确认中…' });expect((pending as HTMLButtonElement).disabled).toBe(true);fireEvent.click(pending);expect(signSupplierReturn).toHaveBeenCalledTimes(1);
});
it('shows definite denials without reporting a successful signature', async () => {
  vi.mocked(signSupplierReturn).mockRejectedValueOnce(new ApiError('退货签收授权不可用', 403));const { onSigned } = mount();await confirm();
  expect((await screen.findByRole('alert')).textContent).toContain('退货签收授权不可用');expect(onSigned).not.toHaveBeenCalled();
});
it('isolates pending request IDs by hospital and account', () => {
  sessionStorage.setItem(returnSignKey('hospital-a', 'tenant1:testMCP', 42), 'old-sign-request-0000001');
  const first = mount(undefined, 'tenant2:another', 'hospital-a');expect(screen.queryByRole('button', { name: '继续核实签收' })).toBeNull();first.unmount();
  mount(undefined, 'tenant1:testMCP', 'hospital-b');expect(screen.queryByRole('button', { name: '继续核实签收' })).toBeNull();
});

it('refuses all remaining quantities without including boxes already signed or disputed', async () => {
  vi.mocked(signSupplierReturnBatches).mockImplementation(async (_instance, _id, key) => ({
    accepted:true,returnId:42,status:'DISPUTED',recordedAt:'2026-12-09T15:00:00',requestKey:key,
  }));
  const onRecorded = vi.fn().mockResolvedValue(undefined);
  const firstBatch = {id:10,drugName:'药品甲',batchNo:'A',expiryDate:null,unit:'盒',
    requestedQuantity:4,outboundQuantity:4,receivedQuantity:1,disputedQuantity:1};
  render(<QueryClientProvider client={new QueryClient()}>
    <DrugReturnBatchSign instance="hospital-a" ownerKey="testMCP" id={42}
      lines={[firstBatch,{...firstBatch,id:11,batchNo:'B',receivedQuantity:4,disputedQuantity:0}]}
      onRecorded={onRecorded} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole('button',{name:'分批签收或登记差异'}));
  fireEvent.click(screen.getByRole('button',{name:'拒签全部待处理数量'}));
  fireEvent.change(screen.getByLabelText('全部待处理数量的拒签原因'),{target:{value:'外包装破损'}});
  fireEvent.click(screen.getByRole('button',{name:'确认本次登记'}));
  await waitFor(() => expect(onRecorded).toHaveBeenCalledWith('DISPUTED'));
  expect(signSupplierReturnBatches).toHaveBeenCalledWith('hospital-a',42,expect.any(String),[
    {batchLineId:10,receivedQuantity:0,disputedQuantity:2,reason:'外包装破损'},
  ]);
});
