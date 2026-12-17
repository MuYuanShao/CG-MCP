import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../lib/api';
import { getDrug, getDrugCapabilities, getDrugCodeMappings, getDrugMetadata, listDrugInstances, listDrugs } from '../services/drugRemote';
import DrugRemoteManagement from './DrugRemoteManagement';

vi.mock('../services/drugRemote', () => ({ getDrugCapabilities: vi.fn(), getDrugMetadata: vi.fn(), listDrugInstances: vi.fn(), listDrugs: vi.fn(), getDrug: vi.fn(),getDrugAdmission:vi.fn().mockRejectedValue(new Error('D05独立用例另测')), getDrugCodeMappings: vi.fn() }));
vi.mock('./drugremote/DrugSubmissions', () => ({ default: ({ canSubmit }: { canSubmit: boolean }) => <p>{canSubmit ? 'test-submit-enabled' : 'test-submit-disabled'}</p> }));
vi.mock('./drugremote/DrugExport', () => ({ default: () => <button>test-export</button> }));
vi.mock('./drugremote/DrugAccessSettings', () => ({ default: () => null }));
vi.mock('./drugremote/DrugContracts', () => ({ default: () => null }));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listDrugInstances).mockResolvedValue([{ id: 'hospital-a', name: '医院A' }, { id: 'hospital-b', name: '医院B' }]);
  vi.mocked(getDrugMetadata).mockResolvedValue({ dosageForms: [], productCategories: [],draftFields:['genericName','specification','manufacturer','purchasePrice'].map(name=>({name,type:name==='purchasePrice'?'BigDecimal':'String',required:true})) });
  vi.mocked(listDrugs).mockResolvedValue({ records: [], total: 0, current: 1, pageSize: 20 });
  vi.mocked(getDrugCapabilities).mockResolvedValue({ read: true, submit: true, contractUpload: true, export: true });
});
afterEach(cleanup);
async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><DrugRemoteManagement ownerKey="supplier-a" permissions={['drugs:read', 'drugs:submit', 'drugs:contracts:upload', 'drugs:export']} /></QueryClientProvider>);
  await screen.findByRole('option', { name: '医院A' });
  fireEvent.change(screen.getByLabelText('医院'), { target: { value: 'hospital-a' } });
}
it('closes cached successful write capabilities when refresh fails', async () => {
  await mount();await screen.findByRole('button', { name: 'test-export' });
  expect((screen.getByRole('button', {name:'新增非医保药品'}) as HTMLButtonElement).disabled).toBe(false);
  vi.mocked(getDrugCapabilities).mockRejectedValueOnce(new Error('test offline'));
  fireEvent.click(screen.getByRole('button', { name: '刷新可用功能' }));
  await screen.findByText(/无法确认医院可用功能/);
  expect(screen.queryByRole('button', { name: 'test-export' })).toBeNull();
  expect((screen.getByRole('button', {name:'新增非医保药品'}) as HTMLButtonElement).disabled).toBe(true);
});
it('does not reuse previous hospital capabilities while the new hospital is pending', async () => {
  vi.mocked(getDrugCapabilities).mockImplementation(instance => instance === 'hospital-a' ? Promise.resolve({ read: true, submit: true, contractUpload: true, export: true }) : new Promise(() => {}));
  await mount();await screen.findByRole('button', { name: 'test-export' });
  fireEvent.change(screen.getByLabelText('医院'), { target: { value: 'hospital-b' } });
  await screen.findByText('正在核验当前医院可用功能…');
  expect(screen.queryByRole('button', { name: 'test-export' })).toBeNull();
  expect((screen.getByRole('button', {name:'新增非医保药品'}) as HTMLButtonElement).disabled).toBe(true);
});
it('keeps a blocked drug visible and shows the contract reasons in its details', async () => {
  const drug = {
    id: 57, hospitalDrugCode: 'YP00070', genericName: '验收药品', tradeName: null, dosageForm: null,
    specification: null, manufacturer: null, approvalNo: null, productCategory: null, specialFlags: null,
    enabled: true, supplyContractBlocks: ['药品合同已到期', '供货协议已到期'],
  };
  vi.mocked(listDrugs).mockResolvedValue({ records: [drug], total: 1, current: 1, pageSize: 20 });
  vi.mocked(getDrug).mockResolvedValue(drug);
  vi.mocked(getDrugCodeMappings).mockResolvedValue([]);
  await mount();
  const status = '新采购受限 · 药品合同已到期、供货协议已到期';
  await screen.findByText(status);
  fireEvent.click(screen.getByRole('button', { name: '详情' }));
  await waitFor(() => expect(screen.getAllByText(status)).toHaveLength(2));
});
it('shows explicit remote denial rather than enabling local write permissions', async () => {
  vi.mocked(getDrugCapabilities).mockResolvedValue({ read: true, submit: false, contractUpload: false, export: false });
  await mount();await screen.findByText(/资料提交未授权；合同上传未授权；目录导出未授权/);
  expect(screen.queryByRole('button', { name: 'test-export' })).toBeNull();expect((screen.getByRole('button', {name:'新增非医保药品'}) as HTMLButtonElement).disabled).toBe(true);
});

it('cancels the old hospital query and retries only the current selection', async () => {
  let previousSignal: AbortSignal | undefined;
  vi.mocked(listDrugs)
    .mockImplementationOnce((_instance, _keyword, _page, _form, _category, signal) => {
      previousSignal = signal;
      return new Promise(() => {});
    })
    .mockRejectedValueOnce(new Error('药品查询超时，请稍后重试。'));
  await mount();
  await waitFor(() => expect(previousSignal).toBeDefined());
  fireEvent.change(screen.getByLabelText('医院'), { target: { value: 'hospital-b' } });
  await screen.findByText('药品查询超时，请稍后重试。');
  expect(previousSignal?.aborted).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重试查询目录' }));
  await screen.findByText('当前授权范围内没有符合条件的药品。');
  expect(vi.mocked(listDrugs).mock.calls.map(call => call[0])).toEqual(['hospital-a', 'hospital-b', 'hospital-b']);
});

it('hides cached data during catalog refresh and after hospital access is denied', async () => {
  await mount();
  await screen.findByRole('table');
  await screen.findByRole('button', { name: 'test-export' });
  vi.mocked(listDrugs).mockImplementationOnce(() => new Promise(() => {}));
  let deny!: (error: Error) => void;
  vi.mocked(getDrugCapabilities).mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }));
  fireEvent.click(screen.getByRole('button', { name: '刷新可用功能' }));
  await screen.findByText('正在查询药品目录…');
  expect(screen.queryByRole('table')).toBeNull();
  await act(async () => { deny(new ApiError('授权已撤销', 403)); });
  await screen.findByText('当前账号没有该医院的药品访问权限。');
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByRole('button', { name: 'test-export' })).toBeNull();
  expect(screen.queryByRole('button', {name:'新增非医保药品'})).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '刷新可用功能' }));
  await screen.findByRole('table');
  await screen.findByRole('button', { name: 'test-export' });
});

it.each([3, 0])('moves to the last available page when the authorized total drops to %i', async total => {
  let visibleTotal = 5;
  vi.mocked(listDrugs).mockImplementation(async (_instance, _keyword, page) =>
    ({ records: [], total: visibleTotal, current: page, pageSize: 2 }));
  await mount();
  await screen.findByText('第 1 页 / 共 3 页');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第 2 页 / 共 3 页');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第 3 页 / 共 3 页');
  visibleTotal = total;
  fireEvent.click(screen.getByRole('button', { name: '刷新可用功能' }));
  const last = Math.max(1, Math.ceil(total / 2));
  await screen.findByText(`第 ${last} 页 / 共 ${last} 页`);
  expect(vi.mocked(listDrugs).mock.calls.map(call => call[2])).toEqual([1, 2, 3, 3, last]);
});

it('requeries the applied search and returns to the first page on a new filter', async () => {
  vi.mocked(listDrugs).mockImplementation(async (_instance, _keyword, page) =>
    ({ records: [], total: 5, current: page, pageSize: 2 }));
  await mount();
  await screen.findByText('第 1 页 / 共 3 页');
  const search = screen.getByRole('textbox', { name: '药品名称' });
  fireEvent.change(search, { target: { value: ' sample ' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() => expect(vi.mocked(listDrugs).mock.calls.at(-1)?.slice(1, 3)).toEqual(['sample', 1]));
  await screen.findByText('第 1 页 / 共 3 页');
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() => expect(vi.mocked(listDrugs)).toHaveBeenCalledTimes(3));
  await screen.findByText('第 1 页 / 共 3 页');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第 2 页 / 共 3 页');
  fireEvent.change(search, { target: { value: 'new' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await screen.findByText('第 1 页 / 共 3 页');
  expect(vi.mocked(listDrugs).mock.calls.at(-1)?.slice(1, 3)).toEqual(['new', 1]);
});
