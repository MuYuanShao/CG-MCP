import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getDrugBatch, listSubmissions, submissionOptions, submitDrugWithContract } from '../../services/drugSubmissions';
import { getDrugMetadata } from '../../services/drugRemote';
import DrugSubmissions from './DrugSubmissions';

vi.mock('../../services/drugRemote', () => ({ getDrugMetadata: vi.fn() }));
vi.mock('../../services/drugSubmissions', () => ({
  getDrugBatch: vi.fn(), listSubmissions: vi.fn(), lookupSubmission: vi.fn(), submissionOptions: vi.fn(),
  submitDrug: vi.fn(), submitDrugWithContract: vi.fn(), getSubmissionDraft: vi.fn(),
  getSubmissionHistory: vi.fn(), resubmitDrug: vi.fn(),
}));
vi.mock('./DrugSyncPanel', () => ({ default: () => null }));
vi.mock('./DrugDraftFields', () => ({ default: () => null }));

beforeEach(() => {
  sessionStorage.clear(); vi.resetAllMocks();
  vi.mocked(getDrugMetadata).mockResolvedValue({dosageForms:[],productCategories:[],draftFields:['genericName','specification','manufacturer','purchasePrice'].map(name=>({name,type:name==='purchasePrice'?'BigDecimal':'String',required:true}))});
  vi.mocked(getDrugBatch).mockResolvedValue({ revision: null, rows: [], busy: false });
  vi.mocked(listSubmissions).mockResolvedValue({ content: [], totalElements: 0 });
  vi.mocked(submissionOptions).mockResolvedValue({ productCategories: [{ code: 'TEST', label: '测试类别' }] });
  vi.mocked(submitDrugWithContract).mockResolvedValue({ accepted: true } as never);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const element = (canSubmit: boolean) => <QueryClientProvider client={client}>
    <DrugSubmissions instance="test-instance" ownerKey="test-owner" canSubmit={canSubmit} canUploadContract />
  </QueryClientProvider>;
  const view = render(element(true));
  view.container.querySelector('details')!.open = true;
  return { view, element };
}

it('keeps submission usable after a revoked permission aborts file hashing', async () => {
  const { view, element } = mount();
  const price = screen.getByLabelText<HTMLInputElement>('采购价 *');
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '提交资料' }).disabled).toBe(false));

  const bytes = new TextEncoder().encode('%PDF-1.7 TEST');
  const original = new File([bytes], 'test.pdf', { type: 'application/pdf' });
  let finishRead!: (value: ArrayBuffer) => void;
  let reads = 0;
  Object.defineProperty(original, 'arrayBuffer', { value: () => {
    reads += 1;
    return reads === 1 ? new Promise<ArrayBuffer>(resolve => { finishRead = resolve; }) : Promise.resolve(bytes.buffer);
  } });

  fireEvent.change(screen.getByLabelText('通用名 *'), { target: { value: 'TEST ONLY' } });
  fireEvent.change(screen.getByLabelText('规格 *'), { target: { value: 'TEST' } });
  fireEvent.change(screen.getByLabelText('生产企业 *'), { target: { value: 'TEST' } });
  fireEvent.change(price, { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('合同有效期'), { target: { value: '2029-01-01' } });
  fireEvent.change(screen.getByLabelText('合同附件'), { target: { files: [original] } });

  fireEvent.click(screen.getByRole('button', { name: '提交资料' }));
  await waitFor(() => expect(reads).toBe(1));

  // 权限被撤（能力接口抖动）会让 useLayoutEffect 的 cleanup 中止准备中的上传。
  view.rerender(element(false));
  view.rerender(element(true));
  await act(async () => { finishRead(bytes.buffer); });

  expect(submitDrugWithContract).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('spd-drug-submission:test-owner:test-instance')).toBeNull();

  // 恢复权限会重建表单，并让 options/schema 查询重新拉取；按钮恢复可点才代表门禁真的放开了。
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '提交资料' });
  await waitFor(() => expect(submit.disabled).toBe(false), { timeout: 2000 });

  // 修复前 activeSubmission 仍指向已中止的 controller：send() 会在入口静默 return，
  // 既不会重读文件，也不会发出请求。
  fireEvent.submit(submit.closest('form')!);
  await waitFor(() => expect(reads).toBeGreaterThan(1));
  await waitFor(() => expect(submitDrugWithContract).toHaveBeenCalledTimes(1));
  expect(JSON.parse(sessionStorage.getItem('spd-drug-submission:test-owner:test-instance')!).key)
    .toBe(vi.mocked(submitDrugWithContract).mock.calls[0]![1]);
});
