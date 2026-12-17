import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { getDrugBatch, getSubmissionDraft, getSubmissionHistory, resubmitDrug, listSubmissions, lookupSubmission, submissionOptions, submitDrug, type SubmissionReceipt } from '../../services/drugSubmissions';
import DrugSubmissions from './DrugSubmissions';
import {getDrugMetadata} from '../../services/drugRemote';
vi.mock('../../services/drugRemote',()=>({getDrugMetadata:vi.fn()}));

vi.mock('../../services/drugSubmissions', () => ({ getDrugBatch: vi.fn(), listSubmissions: vi.fn(), lookupSubmission: vi.fn(), submissionOptions: vi.fn(), submitDrug: vi.fn(), getSubmissionDraft: vi.fn(), getSubmissionHistory: vi.fn(), resubmitDrug: vi.fn() }));
vi.mock('./DrugSyncPanel', () => ({default: () => null}));
vi.mock('./DrugDraftFields', () => ({default: () => null}));
beforeEach(() => {
  sessionStorage.clear(); vi.resetAllMocks();
  vi.mocked(getDrugMetadata).mockResolvedValue({dosageForms:[],productCategories:[],draftFields:['genericName','specification','manufacturer','purchasePrice'].map(name=>({name,type:name==='purchasePrice'?'BigDecimal':'String',required:true}))});
  vi.mocked(getDrugBatch).mockResolvedValue({ revision: null, rows: [], busy: false });
  vi.mocked(listSubmissions).mockResolvedValue({ content: [], totalElements: 0 });
  vi.mocked(submissionOptions).mockResolvedValue({ productCategories: [{ code: 'TEST', label: '测试类别' }] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount(canSubmit: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(<QueryClientProvider client={client}><DrugSubmissions instance="test-instance" ownerKey="test-owner" canSubmit={canSubmit} /></QueryClientProvider>);
  view.container.querySelector('details')!.open = true;
  return view;
}
it('blocks submission when the hospital field metadata is incomplete',async()=>{
 vi.mocked(getDrugMetadata).mockResolvedValue({dosageForms:[],productCategories:[],draftFields:[{name:'genericName',type:'String'}]});mount(true);await screen.findByText(/院方字段契约不完整/);expect((screen.getByRole('button',{name:'提交资料'}) as HTMLButtonElement).disabled).toBe(true);expect(submitDrug).not.toHaveBeenCalled();
});

it('creates and saves a valid request ID on LAN HTTP without randomUUID', async () => {
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('验收拒绝', 400));
  mount(true);
  fireEvent.change(screen.getByLabelText('通用名 *'), { target: { value: 'testMCP-非临床' } });
  fireEvent.change(screen.getByLabelText('规格 *'), { target: { value: 'TEST' } });
  fireEvent.change(screen.getByLabelText('生产企业 *'), { target: { value: 'testMCP非真实药厂' } });
  fireEvent.change(screen.getByLabelText('采购价 *'), { target: { value: '1' } });
  const send = screen.getByRole('button', { name: '提交资料' }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await screen.findByText('验收拒绝');
  expect(submitDrug).toHaveBeenCalledTimes(1);
  const key = vi.mocked(submitDrug).mock.calls[0]![1];
  expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(JSON.parse(sessionStorage.getItem('spd-drug-submission:test-owner:test-instance')!).key).toBe(key);
});

it('keeps an untouched or cleared purchase price blank and requires explicit input', async () => {
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('验收拒绝', 400));
  mount(true);
  fireEvent.change(screen.getByLabelText('通用名 *'), { target: { value: 'TEST ONLY' } });
  fireEvent.change(screen.getByLabelText('规格 *'), { target: { value: 'TEST' } });
  fireEvent.change(screen.getByLabelText('生产企业 *'), { target: { value: 'TEST' } });
  const price = screen.getByLabelText<HTMLInputElement>('采购价 *');
  const send = screen.getByRole<HTMLButtonElement>('button', { name: '提交资料' });
  await waitFor(() => expect(send.disabled).toBe(false));

  expect(price.value).toBe('');
  fireEvent.click(send);
  await screen.findByText('请填写采购价');
  expect(submitDrug).not.toHaveBeenCalled();

  fireEvent.change(price, { target: { value: '10' } });
  expect(screen.queryByText('请填写采购价')).toBeNull();
  fireEvent.change(price, { target: { value: '' } });
  expect(price.value).toBe('');
  fireEvent.submit(send.closest('form')!);
  await screen.findByText('请填写采购价');
  expect(submitDrug).not.toHaveBeenCalled();

  fireEvent.change(price, { target: { value: '10.25' } });
  fireEvent.click(send);
  await waitFor(() => expect(submitDrug).toHaveBeenCalledTimes(1));
  expect(vi.mocked(submitDrug).mock.calls[0]?.[2].purchasePrice).toBe(10.25);
});

it('rechecks on reopening and recovers from a page removed by a smaller result set', async () => {
  vi.mocked(listSubmissions)
    .mockResolvedValueOnce({ content: [], totalElements: 21 })
    .mockResolvedValueOnce({ content: [], totalElements: 21 })
    .mockResolvedValueOnce({ content: [], totalElements: 1 })
    .mockResolvedValueOnce({ content: [], totalElements: 1 });
  const view = mount(false);
  await screen.findByText('共 21 条提交');
  fireEvent.click(screen.getByRole('button', { name: '下一页记录' }));
  await screen.findByText('第 2 页');
  const details = view.container.querySelector('details')!;
  details.open = false;
  fireEvent(details, new Event('toggle'));
  details.open = true;
  fireEvent(details, new Event('toggle'));
  await screen.findByText('共 1 条提交');
  expect(screen.getByText('第 1 页')).toBeTruthy();
  expect(vi.mocked(listSubmissions).mock.calls.map(call => call[1])).toEqual([1, 2, 2, 1]);
});

it('jumps through server pages and opens the selected record history without expanding the list', async () => {
  const first: SubmissionReceipt = { id: 'record-first', submissionKey: 'test-submission-first', pendingId: 1, revision: 1,
    createdAt: '', genericName: 'FIRST TEST', businessStatus: 'PENDING', formalDrugId: null, accepted: true };
  const last: SubmissionReceipt = { ...first, id: 'record-last', submissionKey: 'test-submission-last', genericName: 'LAST TEST', businessStatus: 'REJECTED' };
  vi.mocked(listSubmissions).mockImplementation(async (_instance, current) => ({ content: [current === 3 ? last : first], totalElements: 41 }));
  vi.mocked(getSubmissionDraft).mockResolvedValue({ receipt: last, draft: { genericName: 'LAST TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 10 } });
  vi.mocked(getSubmissionHistory).mockResolvedValue([]);
  mount(false);
  await screen.findByText('test-submission-first');
  fireEvent.click(screen.getByRole('button', { name: '末页记录' }));
  const table = await screen.findByRole('table', { name: '本人提交记录' });
  await within(table).findByText('test-submission-last');
  expect(within(table).queryByText('test-submission-first')).toBeNull();
  expect((screen.getByRole('button', { name: '下一页记录' }) as HTMLButtonElement).disabled).toBe(true);
  const trigger = within(table).getByRole('button', { name: '查看资料与历史' });
  fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('当前查看提交号：test-submission-last');
  expect(getSubmissionDraft).toHaveBeenCalledWith('test-instance', 'record-last', expect.any(AbortSignal));
  fireEvent.click(within(dialog).getByRole('button', { name: '关闭资料查看' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  fireEvent.click(screen.getByRole('button', { name: '首页记录' }));
  await screen.findByText('test-submission-first');
  expect(vi.mocked(listSubmissions).mock.calls.map(call => call[1])).toEqual([1, 3, 1]);
});

it('blocks sending after the dictionary fails and allows retrying the dictionary', async () => {
  vi.mocked(submissionOptions).mockRejectedValueOnce(new Error('药品申请查询超时，请稍后刷新。'));
  mount(true);
  await screen.findByText(/表单字典加载失败/);
  const send = screen.getByRole('button', { name: '提交资料' }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.submit(send.closest('form')!);
  expect(submitDrug).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试加载提交字典' }));
  await waitFor(() => expect(send.disabled).toBe(false));
  expect(submissionOptions).toHaveBeenCalledTimes(2);
});

it.each([false, true])('stops a late 404 from sending after closing the form, resubmission=%s', async resubmission => {
  const key = 'test-submission-key-001';
  const storageKey = 'spd-drug-submission:test-owner:test-instance';
  const draft = { genericName: 'TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 };
  sessionStorage.setItem(storageKey, JSON.stringify({
    key, draft, uncertain: true, ...(resubmission ? { parentId: 'test-parent', expectedRevision: 2 } : {}),
  }));
  let finishLookup!: (error: Error) => void;
  vi.mocked(lookupSubmission).mockReturnValueOnce(new Promise((_resolve, reject) => { finishLookup = reject; }));
  const view = mount(true);
  const retry = screen.getByRole('button', { name: '用原提交号重试' }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(lookupSubmission).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(lookupSubmission).mock.calls[0]![2];
  view.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => { finishLookup(new ApiError('not found', 404)); });
  expect(submitDrug).not.toHaveBeenCalled();
  expect(resubmitDrug).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!).key).toBe(key);
});

it('keeps recovery available for an unaccepted receipt and recognizes a later acceptance', async () => {
  const key = 'test-submission-key-001';
  const draft = { genericName: 'TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 };
  sessionStorage.setItem('spd-drug-submission:test-owner:test-instance', JSON.stringify({ key, draft, uncertain: true }));
  const pending: SubmissionReceipt = { id: 'test', submissionKey: key, pendingId: null,
    revision: 1, createdAt: '', genericName: 'TEST', businessStatus: null, formalDrugId: null, accepted: false };
  vi.mocked(lookupSubmission).mockResolvedValue(pending);
  mount(true);
  const check = screen.getByRole('button', { name: '按原提交号核实结果' });
  fireEvent.click(check);
  await screen.findByText('受理：待核实；业务状态：待查询');
  const retry = screen.getByRole('button', { name: '用原提交号重试' }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(lookupSubmission).toHaveBeenCalledTimes(2));
  expect(submitDrug).not.toHaveBeenCalled();
  await waitFor(() => expect((check as HTMLButtonElement).disabled).toBe(false));
  vi.mocked(lookupSubmission).mockResolvedValueOnce({ ...pending, accepted: true, businessStatus: 'PENDING' });
  fireEvent.click(check);
  await screen.findByText('受理：SPD 已接收；业务状态：待审批');
  expect(screen.queryByRole('button', { name: '用原提交号重试' })).toBeNull();
});

it('locks uncertain attempt and retries the same key and body', async () => {
  vi.mocked(submitDrug).mockRejectedValue(new ApiError('结果待核实', 503));
  vi.mocked(lookupSubmission).mockRejectedValue(new ApiError('not found', 404));
  mount(true);
  fireEvent.change(screen.getByLabelText('通用名 *'), { target: { value: 'TEST ONLY' } });
  fireEvent.change(screen.getByLabelText('规格 *'), { target: { value: 'TEST' } });
  fireEvent.change(screen.getByLabelText('生产企业 *'), { target: { value: 'TEST' } });
  fireEvent.change(screen.getByLabelText('采购价 *'), { target: { value: '1' } });
  await waitFor(() => expect((screen.getByRole('button', { name: '提交资料' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '提交资料' }));
  await screen.findByText('结果待核实');
  expect((screen.getByLabelText('通用名 *') as HTMLInputElement).closest('fieldset')!.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: '开始另一份资料' })).toBeNull();
  const first = vi.mocked(submitDrug).mock.calls[0];
  if (!first) throw new Error('Initial submission was not captured');
  fireEvent.click(screen.getByRole('button', { name: '用原提交号重试' }));
  await waitFor(() => expect(submitDrug).toHaveBeenCalledTimes(2));
  expect(vi.mocked(submitDrug).mock.calls[1]?.slice(0, 3)).toEqual(first.slice(0, 3));
  await waitFor(() => expect((screen.getByRole('button', { name: '用原提交号重试' }) as HTMLButtonElement).disabled).toBe(false));
  vi.mocked(submitDrug).mockRejectedValueOnce(new ApiError('暂时无提交权限', 403));
  fireEvent.click(screen.getByRole('button', { name: '用原提交号重试' }));
  await screen.findByText('暂时无提交权限');
  expect(screen.queryByRole('button', { name: '开始另一份资料' })).toBeNull();
  await waitFor(() => expect((screen.getByRole('button', { name: '按原提交号核实结果' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '按原提交号核实结果' }));
  await screen.findByText(/暂未查到受理结果，不能据此判定提交失败/);
  expect(screen.queryByRole('button', { name: '开始另一份资料' })).toBeNull();
  expect(JSON.parse(sessionStorage.getItem('spd-drug-submission:test-owner:test-instance')!).key).toBe(first[1]);
});

it('does not expose a write form to a read-only user', async () => {
  mount(false);
  await screen.findByText('尚无本人提交记录。');
  expect(screen.queryByRole('button', { name: '提交资料' })).toBeNull();
  expect(submissionOptions).not.toHaveBeenCalled();
  expect(submitDrug).not.toHaveBeenCalled();
});

it('preserves parent and original revision when a resubmission result is uncertain', async () => {
  const receipt: SubmissionReceipt = { id: 'parent-1', submissionKey: 'old-test-key-0001', pendingId: 20, revision: 0,
    createdAt: '', genericName: 'REJECTED TEST', businessStatus: 'REJECTED', formalDrugId: null, accepted: true };
  const original = { genericName: 'REJECTED TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 };
  vi.mocked(listSubmissions).mockResolvedValue({ content: [receipt], totalElements: 1 });
  vi.mocked(getSubmissionDraft).mockResolvedValue({ receipt, draft: original });
  vi.mocked(resubmitDrug).mockRejectedValue(new ApiError('重提结果待核实', 503));
  vi.mocked(lookupSubmission).mockRejectedValue(new ApiError('not found', 404));
  mount(true);
  fireEvent.click(await screen.findByRole('button', { name: '修改后重新申请' }));
  await screen.findByText(/正在重新申请：parent-1/);
  fireEvent.change(screen.getByLabelText('规格 *'), { target: { value: 'UPDATED TEST' } });
  fireEvent.click(screen.getByRole('button', { name: '提交新的申请' }));
  await screen.findByText('重提结果待核实');
  const first = vi.mocked(resubmitDrug).mock.calls[0];
  if (!first) throw new Error('Resubmission was not captured');
  expect(first[1]).toBe('parent-1'); expect(first[3]).toBe(0); expect(first[4].specification).toBe('UPDATED TEST');
  fireEvent.click(screen.getByRole('button', { name: '用原提交号重试' }));
  await waitFor(() => expect(resubmitDrug).toHaveBeenCalledTimes(2));
  expect(vi.mocked(resubmitDrug).mock.calls[1]?.slice(0, 5)).toEqual(first.slice(0, 5));
  expect(submitDrug).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '开始另一份资料' })).toBeNull();
});

it('restores a confirmed failure and lets the supplier correct it with a new key', async () => {
  const storageKey = 'spd-drug-submission:test-owner:test-instance';
  const key = 'test-confirmed-failure-key';
  const draft = { genericName: 'TEST', specification: 'REJECTED SPEC', manufacturer: 'TEST', purchasePrice: 1 };
  sessionStorage.setItem(storageKey, JSON.stringify({ key, draft, parentId: 'parent-1', expectedRevision: 2, uncertain: false }));
  vi.mocked(resubmitDrug).mockRejectedValueOnce(new ApiError('结果待核实', 503));
  mount(true);
  fireEvent.click(await screen.findByRole('button', { name: '解锁资料并修改' }));
  const specification = screen.getByLabelText('规格 *') as HTMLInputElement;
  expect(specification.value).toBe('REJECTED SPEC');
  fireEvent.change(specification, { target: { value: 'CORRECTED SPEC' } });
  const send = screen.getByRole('button', { name: '提交新的申请' }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
  await waitFor(() => expect(resubmitDrug).toHaveBeenCalledTimes(1));
  const [, parent, nextKey, revision, updated] = vi.mocked(resubmitDrug).mock.calls[0]!;
  expect([parent, revision, updated.specification]).toEqual(['parent-1', 2, 'CORRECTED SPEC']);
  expect(nextKey).not.toBe(key);
  expect(submitDrug).not.toHaveBeenCalled();
});

it.each(['collapsed', 'removed'])('cancels a correction draft read when the form is %s', async action => {
  const receipt: SubmissionReceipt = { id: 'parent-1', submissionKey: 'old-test-key-0001', pendingId: 20, revision: 0,
    createdAt: '', genericName: 'REJECTED TEST', businessStatus: 'REJECTED', formalDrugId: null, accepted: true };
  vi.mocked(listSubmissions).mockResolvedValue({ content: [receipt], totalElements: 1 });
  let resolveDraft!: (value: Awaited<ReturnType<typeof getSubmissionDraft>>) => void;
  vi.mocked(getSubmissionDraft).mockImplementationOnce(() => new Promise(resolve => { resolveDraft = resolve; }));
  const view = mount(true);
  fireEvent.click(await screen.findByRole('button', { name: '修改后重新申请' }));
  await waitFor(() => expect(getSubmissionDraft).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(getSubmissionDraft).mock.calls[0]?.[2];
  if (action === 'removed') view.unmount();
  else {
    const details = view.container.querySelector('details')!;
    details.open = false;
    fireEvent(details, new Event('toggle'));
  }
  expect(signal?.aborted).toBe(true);
  await act(async () => resolveDraft({ receipt, draft: { genericName: 'REJECTED TEST', specification: 'TEST', manufacturer: 'TEST', purchasePrice: 1 } }));
  expect(resubmitDrug).not.toHaveBeenCalled();
});
