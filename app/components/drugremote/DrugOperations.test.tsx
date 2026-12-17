import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, requestJson } from '../../lib/api';
import DrugOperations from './DrugOperations';

vi.mock('../../lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('../../lib/api')>(), requestJson: vi.fn(),
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });
it('restores edit differences and the hospital decision from the persistent operation record',async()=>{
 const item={id:'edit',requestKey:'original-edit-key',kind:'EDIT',drugId:46,accepted:true,errorCode:null,createdAt:'',updatedAt:''};
 vi.mocked(requestJson).mockImplementation(async(path)=>String(path).endsWith('/reconcile')?{data:{accepted:true,businessStatus:'REJECTED',available:null,editDetails:{id:'edit',submissionKey:'original-edit-key',drugId:46,businessStatus:'REJECTED',accepted:true,beforeValues:{purchasePrice:10},changes:{purchasePrice:12},decidedBy:1,decidedAt:'2026-11-25 10:00:00',decisionDetail:'补充注册资料'}}}:{data:{items:[item],hasMore:false}});
 render(<QueryClientProvider client={new QueryClient()}><DrugOperations instance="hospital" ownerKey="owner" embedded/></QueryClientProvider>);
 fireEvent.click(await screen.findByRole('button',{name:'核实 SPD 回执'}));await screen.findByText('本次修改资料');expect(screen.getByText('10')).toBeTruthy();expect(screen.getByText('12')).toBeTruthy();expect(screen.getByText(/补充注册资料/)).toBeTruthy();
});

it('returns to the first page after a refresh removes the later page', async () => {
  const item = { id: 'op', requestKey: 'first-page-key', kind: 'SUBMISSION', drugId: null,
    accepted: true, errorCode: null, createdAt: '', updatedAt: '' };
  vi.mocked(requestJson)
    .mockResolvedValueOnce({ data: { items: [item], hasMore: true } })
    .mockResolvedValueOnce({ data: { items: [{ ...item, requestKey: 'second-page-key' }], hasMore: false } })
    .mockResolvedValueOnce({ data: { items: [], hasMore: false } })
    .mockResolvedValueOnce({ data: { items: [item], hasMore: false } });
  const view = render(<QueryClientProvider client={new QueryClient()}><DrugOperations instance="hospital" ownerKey="owner" /></QueryClientProvider>);
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('请求号 first-page-key');
  fireEvent.click(screen.getByRole('button', { name: '下一页对接记录' }));
  await screen.findByText('请求号 second-page-key');
  fireEvent.click(screen.getByRole('button', { name: '刷新对接记录' }));
  await screen.findByText('请求号 first-page-key');
  expect(vi.mocked(requestJson).mock.calls.map(([url]) => new URL(String(url), 'http://localhost').searchParams.get('page'))).toEqual(['1', '2', '2', '1']);
});

it.each([
  [false, 'SPD_SUBMISSION_400', 'SPD 已拒绝请求'],
  [false, 'SPD_SUBMISSION_413', 'SPD 已拒绝请求'],
  [false, 'SPD_CONTRACT_UPLOAD_400', 'SPD 已拒绝请求'],
  [false, 'SPD_CONTRACT_UPLOAD_413', 'SPD 已拒绝请求'],
  [false, 'SUBMISSION_RESULT_UNCERTAIN', '结果待核实'],
  [false, 'SPD_SUBMISSION_409', '结果待核实'],
  [true, 'SPD_SUBMISSION_400', 'SPD 已受理'],
] as const)('shows accepted=%s error=%s as %s', async (accepted, errorCode, label) => {
  vi.mocked(requestJson).mockResolvedValue({ data: { items: [{
    id: 'operation', requestKey: 'test-original-key', kind: 'SUBMISSION', drugId: null,
    accepted, errorCode, createdAt: '2026-11-11T00:00:00Z', updatedAt: '2026-11-11T00:00:00Z',
  }], hasMore: false } });
  const view = render(<QueryClientProvider client={new QueryClient()}>
    <DrugOperations instance="hospital" ownerKey="owner" />
  </QueryClientProvider>);
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText(label + ' · 错误码 ' + errorCode);
  expect(requestJson).toHaveBeenCalledTimes(1);
});

it('checks access again on reopen and hides the old record while refreshing or forbidden', async () => {
  const data = { items: [{
    id: 'operation', requestKey: 'sensitive-original-key', kind: 'SUBMISSION', drugId: null,
    accepted: true, errorCode: null, createdAt: '', updatedAt: '',
  }], hasMore: false };
  vi.mocked(requestJson).mockResolvedValueOnce({ data });
  const view = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { staleTime: 30000 } } })}>
    <DrugOperations instance="hospital" ownerKey="owner" />
  </QueryClientProvider>);
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('请求号 sensitive-original-key');
  details.open = false;
  fireEvent(details, new Event('toggle'));
  let deny!: (error: Error) => void;
  vi.mocked(requestJson).mockReturnValueOnce(new Promise((_resolve, reject) => { deny = reject; }));
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('正在查询对接记录…');
  expect(screen.queryByText('请求号 sensitive-original-key')).toBeNull();
  deny(new ApiError('授权已撤销', 403));
  await screen.findByText('授权已撤销');
  expect(screen.queryByText('请求号 sensitive-original-key')).toBeNull();
  expect((screen.getByRole('button', { name: '下一页对接记录' }) as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect(requestJson).toHaveBeenCalledTimes(2));
});

it('keeps reconciliation pending until the updated journal has been read', async () => {
  const item = { id: 'operation', requestKey: 'original-key', kind: 'SUBMISSION', drugId: null,
    accepted: false, errorCode: null, createdAt: '', updatedAt: '' };
  let finishRefresh!: (value: { data: { items: object[]; hasMore: boolean } }) => void;
  vi.mocked(requestJson)
    .mockResolvedValueOnce({ data: { items: [item], hasMore: false } })
    .mockResolvedValueOnce({ data: { accepted: true, businessStatus: 'PENDING', available: null } })
    .mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
  const view = render(<QueryClientProvider client={new QueryClient()}>
    <DrugOperations instance="hospital" ownerKey="owner" />
  </QueryClientProvider>);
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  fireEvent.click(await screen.findByRole('button', { name: '核实 SPD 回执' }));
  await screen.findByText('正在查询对接记录…');
  expect(screen.queryByText('请求号 original-key')).toBeNull();
  expect((screen.getByRole('button', { name: '刷新对接记录' }) as HTMLButtonElement).disabled).toBe(true);
  expect(requestJson).toHaveBeenCalledTimes(3);
  finishRefresh({ data: { items: [{ ...item, accepted: true }], hasMore: false } });
  await screen.findByText('SPD 已受理');
  await screen.findByText('SPD 已确认受理 · 待审批');
  expect((screen.getByRole('button', { name: '核实 SPD 回执' }) as HTMLButtonElement).disabled).toBe(false);
});
