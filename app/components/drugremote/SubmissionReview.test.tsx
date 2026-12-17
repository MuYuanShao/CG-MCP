import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { getSubmissionDraft, getSubmissionHistory, type SubmissionReceipt } from '../../services/drugSubmissions';
import SubmissionReview from './SubmissionReview';

vi.mock('../../services/drugSubmissions', () => ({ getSubmissionDraft: vi.fn(), getSubmissionHistory: vi.fn() }));
const receipt: SubmissionReceipt = { id: 'child', submissionKey: 'test-child', pendingId: 2, revision: 0, createdAt: '', genericName: '测试', businessStatus: 'PENDING', formalDrugId: null, accepted: true, parentSubmissionId: 'parent' };
const draft = { genericName: '测试', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 0 };
beforeEach(() => { vi.resetAllMocks(); vi.mocked(getSubmissionHistory).mockResolvedValue([]); });
afterEach(cleanup);
function mount(id = 'child', ownerKey = 'supplier-a') {
  const select = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><SubmissionReview instance="hospital-a" ownerKey={ownerKey} id={id} onSelect={select} onClose={() => {}} /></QueryClientProvider>);
  return select;
}
it('compares real returned drafts, preserves zero and navigates to the parent', async () => {
  vi.mocked(getSubmissionDraft).mockImplementation(async (_, id) => ({ receipt: id === 'child' ? receipt : { ...receipt, id: 'parent', parentSubmissionId: null }, draft: { ...draft, specification: id === 'child' ? 'NEW TEST' : 'OLD TEST' } }));
  const select = mount();
  const row = (await screen.findByRole('rowheader', { name: '规格' })).closest('tr')!;
  await within(row).findByText('OLD TEST');
  expect(within(row).getByText('NEW TEST')).toBeTruthy();
  expect(within(row).getByText('已变化')).toBeTruthy();
  const price = screen.getByRole('rowheader', { name: '采购价' }).closest('tr')!;
  expect(within(price).getAllByText('0')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '查看上一次申请' }));
  expect(select).toHaveBeenCalledWith('parent');
});
it('shows and compares returned extended fields and explicit false values', async()=>{
 vi.mocked(getSubmissionDraft).mockImplementation(async(_,id)=>({receipt:id==='child'?receipt:{...receipt,id:'parent',parentSubmissionId:null},draft:{...draft,productionAddress:id==='child'?'新生产地址':'旧生产地址',referencePreparation:false}}));
 mount();const row=(await screen.findByRole('rowheader',{name:'生产地址'})).closest('tr')!;
 await within(row).findByText('旧生产地址');expect(within(row).getByText('新生产地址')).toBeTruthy();expect(within(row).getByText('已变化')).toBeTruthy();
 expect(within(screen.getByRole('rowheader',{name:'参比制剂'}).closest('tr')!).getAllByText('false')).toHaveLength(2);
});
it('never reports unchanged fields when the parent is unauthorized or unavailable', async () => {
  vi.mocked(getSubmissionDraft).mockImplementation(async (_, id) => { if (id === 'parent') throw new Error('未授权'); return { receipt, draft }; });
  mount();
  await screen.findByText(/上一次申请读取失败，暂不能判断字段变化/);
  expect(screen.queryByText('相同')).toBeNull();
  expect(screen.getAllByText('待核实')).toHaveLength(10);
});
it('shows a failed current lookup without rendering stale draft fields', async () => {
  vi.mocked(getSubmissionDraft).mockRejectedValue(new Error('申请不存在或未授权'));
  mount('foreign-id', 'supplier-b');
  await screen.findByText(/资料读取失败：申请不存在或未授权/);
  expect(screen.queryByRole('table')).toBeNull();
  expect(getSubmissionDraft).toHaveBeenCalledWith('hospital-a', 'foreign-id', expect.any(AbortSignal));
});

it.each(['draft', 'history'])('hides previously loaded details when %s refresh is forbidden and restores them on success', async resource => {
  vi.mocked(getSubmissionDraft).mockResolvedValue({ receipt: { ...receipt, parentSubmissionId: null }, draft });
  vi.mocked(getSubmissionHistory).mockResolvedValue([{
    revision: 1, action: 'SUBMITTED', createdAt: '', pendingId: 2, genericName: '历史资料',
    businessStatus: 'PENDING', formalDrugId: null,
  }]);
  mount();
  await screen.findByText('业务状态：待审批');
  await screen.findByText('历史资料 · 当前业务状态：待审批');

  const error = new ApiError('拒绝访问', 403);
  if (resource === 'draft') vi.mocked(getSubmissionDraft).mockRejectedValueOnce(error);
  else vi.mocked(getSubmissionHistory).mockRejectedValueOnce(error);
  const refresh = screen.getByRole('button', { name: '刷新资料和状态' });
  fireEvent.click(refresh);
  await screen.findByText(/当前申请不可访问/);
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByText('业务状态：待审批')).toBeNull();
  expect(screen.queryByText(/历史资料/)).toBeNull();

  fireEvent.click(refresh);
  await screen.findByText('业务状态：待审批');
  await screen.findByText('历史资料 · 当前业务状态：待审批');
});

it('distinguishes a temporary refresh failure and stops showing the last approval status', async () => {
  vi.mocked(getSubmissionDraft).mockResolvedValue({ receipt: { ...receipt, parentSubmissionId: null }, draft });
  mount();
  await screen.findByText('业务状态：待审批');
  vi.mocked(getSubmissionDraft).mockRejectedValueOnce(new ApiError('SPD 暂不可用', 503));
  fireEvent.click(screen.getByRole('button', { name: '刷新资料和状态' }));
  await screen.findByText(/暂无法确认当前审批状态/);
  expect(screen.queryByText(/当前申请不可访问/)).toBeNull();
  expect(screen.queryByText('业务状态：待审批')).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});
