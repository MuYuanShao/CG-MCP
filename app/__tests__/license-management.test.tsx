import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { getLicenseDrug, listDrugInstances, listLicenseSyncDrugs, syncLicenseSnapshot, type DrugSummary } from '../services/drugRemote';
import LicenseAttachment from '../components/LicenseAttachment';
import LicenseManagement from '../components/LicenseManagement';
import { deleteTypedLicenseDraft, exportTypedLicenses, listLicenseSubmissions, queryTypedLicenses, readTypedLicenseAttachment, rollbackLicenseSubmission, saveTypedLicenseDraft, submitTypedLicenseDraft } from '../services/licenses';

vi.mock('../services/licenses', () => ({ queryTypedLicenses: vi.fn(), exportTypedLicenses: vi.fn(), readTypedLicenseAttachment: vi.fn(), saveTypedLicenseDraft: vi.fn(), deleteTypedLicenseDraft: vi.fn(), submitTypedLicenseDraft: vi.fn(), listLicenseSubmissions: vi.fn(), rollbackLicenseSubmission: vi.fn() }));

vi.mock('../services/drugRemote', () => ({
  getLicenseDrug: vi.fn(),
  listDrugInstances: vi.fn(),
  listLicenseSyncDrugs: vi.fn(),
  syncLicenseSnapshot: vi.fn(),
}));

vi.mock('../components/LicensePdfPreview', () => ({
  default: ({ title }: { title: string }) => <canvas role="img" aria-label={title} />,
}));

beforeEach(() => {
  vi.mocked(listLicenseSubmissions).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('queries only a submitted concrete type and paginates the applied filters', async () => {
  vi.mocked(queryTypedLicenses).mockImplementation(async (_filters, page) => ({
    records: [{
      id: page, licenseNo: `LIC-${page}`, licenseName: null, hospitalId: null,
      hospitalName: '测试医院', supplierId: 12, drugId: null, productId: null,
      relatedProduct: null, issueDate: null, expiryDate: null, attachmentName: '证照.pdf',
      status: null, remark: null, hasAttachment: true,
    }],
    total: 26,
    current: page,
    size: 25,
  }));
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><LicenseManagement /></QueryClientProvider>);

  const type = screen.getByLabelText('证照类型');
  const query = screen.getByRole('button', { name: '查询' });
  expect(queryTypedLicenses).not.toHaveBeenCalled();
  fireEvent.change(type, { target: { value: 'ALL' } });
  fireEvent.click(query);
  expect(queryTypedLicenses).not.toHaveBeenCalled();

  fireEvent.change(type, { target: { value: 'BUSINESS' } });
  fireEvent.change(screen.getByLabelText('证照编号'), { target: { value: 'LIC' } });
  expect(queryTypedLicenses).not.toHaveBeenCalled();
  fireEvent.click(query);
  await screen.findByText('LIC-1');
  expect(screen.getByRole('columnheader', { name: '证照类型' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: '营业执照' })).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: '品规或商品' })).toBeNull();
  expect(queryTypedLicenses).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: 'BUSINESS', licenseNo: 'LIC' }), 1, expect.any(AbortSignal), 'catalog',
  );

  expect(readTypedLicenseAttachment).not.toHaveBeenCalled();
  vi.mocked(readTypedLicenseAttachment).mockRejectedValue(new Error('附件已撤销'));
  fireEvent.click(screen.getByRole('button', { name: '证照.pdf' }));
  expect(await screen.findByRole('dialog', { name: '证照附件预览' })).toBeTruthy();
  await screen.findByText('附件已撤销');
  expect(readTypedLicenseAttachment).toHaveBeenCalledWith('BUSINESS', 1, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.change(screen.getByLabelText('证照编号'), { target: { value: '草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '第 2 页' }));
  await screen.findByText('LIC-2');
  expect(queryTypedLicenses).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: 'BUSINESS', licenseNo: 'LIC' }), 2, expect.any(AbortSignal), 'catalog',
  );

  vi.mocked(exportTypedLicenses).mockRejectedValue(new Error('测试导出错误'));
  fireEvent.click(screen.getByRole('button', { name: '导出查询结果' }));
  await screen.findByRole('alert');
  expect(exportTypedLicenses).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'BUSINESS', licenseNo: 'LIC' }), expect.any(AbortSignal), 'catalog',
  );

  fireEvent.click(screen.getByRole('button', { name: '重置' }));
  expect(screen.queryByText('LIC-2')).toBeNull();
  expect(queryTypedLicenses).toHaveBeenCalledTimes(2);
});

it('allows an administrator to query history for review and hides cached results when access is removed', async () => {
  vi.mocked(queryTypedLicenses).mockResolvedValue({
    records: [{
      id: 61, licenseNo: 'LEGACY-61', licenseName: '营业执照', hospitalId: 9,
      hospitalName: '测试医院', supplierId: null, drugId: null, productId: null,
      relatedProduct: null, issueDate: null, expiryDate: null, attachmentName: null,
      status: null, remark: '历史记录的供应商归属待核实', hasAttachment: true,
    }],
    total: 1, current: 1, size: 25,
  });
  vi.mocked(readTypedLicenseAttachment).mockRejectedValue(new Error('测试附件错误'));
  const client = new QueryClient();
  const { rerender } = render(<QueryClientProvider client={client}><LicenseManagement canManage /></QueryClientProvider>);
  expect(screen.queryByRole('option', { name: '历史证照待复核' })).toBeNull();

  rerender(<QueryClientProvider client={client}><LicenseManagement canManage canReviewLegacy /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText('供应商 ID'), { target: { value: '12' } });
  fireEvent.change(screen.getByLabelText('品规 ID'), { target: { value: '95' } });
  fireEvent.change(screen.getByLabelText('证照类型'), { target: { value: 'LEGACY_REVIEW' } });
  expect(screen.queryByLabelText('供应商 ID')).toBeNull();
  expect(screen.queryByLabelText('品规 ID')).toBeNull();
  expect(queryTypedLicenses).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await screen.findByRole('cell', { name: '历史记录的供应商归属待核实' });
  expect(queryTypedLicenses).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'LEGACY_REVIEW', supplierId: '', drugId: '' }), 1, expect.any(AbortSignal), 'catalog',
  );
  expect(screen.getByRole('cell', { name: '营业执照' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '预览附件' }));
  await screen.findByRole('dialog', { name: '证照附件预览' });
  expect(readTypedLicenseAttachment).toHaveBeenCalledWith('LEGACY_REVIEW', 61, expect.any(AbortSignal));

  rerender(<QueryClientProvider client={client}><LicenseManagement canManage /></QueryClientProvider>);
  expect(screen.queryByRole('option', { name: '历史证照待复核' })).toBeNull();
  expect(screen.queryByRole('cell', { name: 'LEGACY-61' })).toBeNull();
  expect(screen.queryByRole('dialog', { name: '证照附件预览' })).toBeNull();
});

it.each([
  { scope: 'supplier', drugId: 0 },
  { scope: 'drug', drugId: '9007199254740993' },
])('syncs $scope only after confirmation and leaves the query idle', async ({ scope, drugId }) => {
  vi.mocked(listDrugInstances).mockResolvedValue([{ id: 'hospital-a', name: '授权医院 A' }]);
  vi.mocked(listLicenseSyncDrugs).mockResolvedValue({
    records: [{ id: drugId, genericName: '授权药品' } as DrugSummary],
    total: 1,
    current: 1,
    pageSize: 20,
  });
  vi.mocked(syncLicenseSnapshot).mockResolvedValue({ current: [] });
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canSync /></QueryClientProvider>);

  expect(listDrugInstances).not.toHaveBeenCalled();
  expect(queryTypedLicenses).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '同步证照' }));
  await screen.findByRole('option', { name: '授权医院 A' });
  fireEvent.change(screen.getByLabelText('授权医院'), { target: { value: 'hospital-a' } });
  if (scope === 'drug') {
    fireEvent.change(screen.getByLabelText('同步范围'), { target: { value: 'drug' } });
    await screen.findByRole('option', { name: '授权药品' });
    fireEvent.change(screen.getByLabelText('授权品规'), { target: { value: drugId } });
  } else {
    expect(listLicenseSyncDrugs).not.toHaveBeenCalled();
  }

  expect(syncLicenseSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '开始同步' }));
  await screen.findByText(/同步已完成/);
  await waitFor(() => expect(syncLicenseSnapshot).toHaveBeenCalledWith(
    'hospital-a', drugId, expect.any(AbortSignal),
  ));
  expect(queryTypedLicenses).not.toHaveBeenCalled();
});

it('creates supplier credentials without a drug and resolves the names of synced drug credentials', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([{ id: 'hospital-a', name: '授权医院 A' }]);
  vi.mocked(saveTypedLicenseDraft).mockResolvedValue({ id: 9, revision: 'saved-revision' });
  vi.mocked(queryTypedLicenses).mockResolvedValue({
    records: [{
      id: 8, licenseNo: 'REG-8', licenseName: null, hospitalId: null, hospitalName: '授权医院 A',
      supplierId: 12, supplierName: '供应商甲', drugId: 32, drugRef: '32', instanceId: 'hospital-a',
      productId: null, relatedProduct: null, issueDate: null, expiryDate: null, attachmentName: null,
      status: null, remark: null, hasAttachment: false,
    }],
    total: 1, current: 1, size: 25,
  });
  vi.mocked(getLicenseDrug).mockResolvedValue({
    id: '32', genericName: '验收药品', specification: '10 mg', hospitalDrugCode: 'DRUG-32',
  } as DrugSummary);
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: '新增证照' }));
  await screen.findByRole('option', { name: '授权医院 A' });
  fireEvent.change(screen.getByLabelText('证照类型 *'), { target: { value: 'BUSINESS' } });
  fireEvent.change(screen.getByLabelText('目标医院 *'), { target: { value: 'hospital-a' } });
  fireEvent.change(screen.getByLabelText('证照编号 *'), { target: { value: 'BUS-1' } });
  fireEvent.change(screen.getByLabelText('到期日期 *'), { target: { value: '2028-01-01' } });
  const pdf = new File(['%PDF-1.4'], '营业执照.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('PDF 附件 *'), { target: { files: [pdf] } });
  expect(screen.queryByLabelText('授权品规 *')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '保存并提交' }));
  await screen.findByRole('dialog', { name: '提交证照审核' });
  expect(submitTypedLicenseDraft).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await screen.findByText(/证照已保存/);
  expect(saveTypedLicenseDraft).toHaveBeenCalledWith('BUSINESS',
    expect.objectContaining({ instanceId: 'hospital-a', drugId: null, licenseNo: 'BUS-1' }), pdf, undefined);
  await waitFor(() => expect(queryTypedLicenses).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'BUSINESS', licenseNo: 'BUS-1' }), 1, expect.anything(), 'drafts'));
  fireEvent.change(screen.getByLabelText('证照编号'), { target: { value: '' } });

  fireEvent.change(screen.getByLabelText('证照类型'), { target: { value: 'DRUG_REGISTRATION' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await screen.findByText('验收药品 · 10 mg · DRUG-32');
  expect(screen.getByRole('cell', { name: '供应商甲' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
});

it('offers edit, send and delete actions only for owned records', async () => {
  vi.mocked(submitTypedLicenseDraft).mockResolvedValue({ submissionKey: 'SPD-OK', state: 'QUEUED', scheduledAt: '2026-12-02T02:00:00Z' });
  vi.mocked(deleteTypedLicenseDraft).mockResolvedValue(undefined);
  vi.mocked(queryTypedLicenses).mockResolvedValue({
    records: [{
      id: 9, licenseNo: 'BUS-9', licenseName: null, hospitalId: null, hospitalName: '授权医院 A',
      supplierId: 12, supplierName: '供应商甲', drugId: 0, drugRef: '0', instanceId: 'hospital-a',
      productId: null, relatedProduct: null, issueDate: null, expiryDate: '2030-01-01', attachmentName: null,
      status: null, remark: null, hasAttachment: false, editable: true, revision: 'rev-1',
    }],
    total: 1, current: 1, size: 25,
  });
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.mouseDown(screen.getByRole('tab', { name: '草稿箱' }), { button: 0, ctrlKey: false });
  fireEvent.change(screen.getByLabelText('证照类型'), { target: { value: 'BUSINESS' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  expect(screen.getByRole('dialog', { name: '编辑证照' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('证照资料已删除。');
  expect(deleteTypedLicenseDraft).toHaveBeenCalledWith('BUSINESS', 9, 'hospital-a', 'rev-1');
  vi.mocked(listLicenseSubmissions).mockResolvedValue([{
    instanceId: 'hospital-a', type: 'BUSINESS', licenseId: 9, licenseNo: 'BUS-9', revision: 'rev-1',
    submissionKey: 'SPD-OK', state: 'QUEUED', scheduledAt: '2026-12-02T02:00:00Z',
    decisionReason: null, lastError: null,
  }]);
  fireEvent.click(await screen.findByRole('button', { name: '提交院方' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  const submissions = await screen.findByRole('table', { name: '证照提交记录' });
  const queuedRow = await within(submissions).findByRole('row', { name: /BUS-9.*SPD-OK.*待发送/ });
  expect(within(queuedRow).getByRole('cell', { name: '营业执照' })).toBeTruthy();
  expect(submitTypedLicenseDraft).toHaveBeenCalledWith('BUSINESS', 9, 'hospital-a', 'rev-1', undefined);
  expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
});
it('opens the magnifier picker on demand and fills only a confirmed authorized drug', async () => {
  vi.mocked(listDrugInstances).mockResolvedValue([
    { id: 'hospital-a', name: '授权医院 A' }, { id: 'hospital-b', name: '授权医院 B' },
  ]);
  vi.mocked(listLicenseSyncDrugs).mockResolvedValue({
    records: [{
      id: '9007199254740993', hospitalDrugCode: 'DRUG-42', genericName: '验收药品',
      specification: '10 mg', manufacturer: '测试厂家',
    } as DrugSummary],
    total: 1, current: 1, pageSize: 20,
  });
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: '新增证照' }));
  await screen.findByRole('option', { name: '授权医院 A' });
  fireEvent.change(screen.getByLabelText('证照类型 *'), { target: { value: 'DRUG_REGISTRATION' } });
  const findDrug = screen.getByRole('button', { name: '查找品规' });
  expect((findDrug as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('目标医院 *'), { target: { value: 'hospital-a' } });
  expect(listLicenseSyncDrugs).not.toHaveBeenCalled();
  fireEvent.click(findDrug);
  await screen.findByRole('dialog', { name: '选择授权品规' });
  fireEvent.click(await screen.findByRole('radio', { name: /选择 验收药品/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '选择授权品规' })).toBeNull());
  const drugInput = screen.getByLabelText('授权品规 *') as HTMLInputElement;
  expect(drugInput.value).toBe('验收药品 · 10 mg · DRUG-42');
  expect(saveTypedLicenseDraft).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('目标医院 *'), { target: { value: 'hospital-b' } });
  expect(drugInput.value).toBe('');
});

it('previews PDF attachments inline and offers a download', async () => {
  const createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/license-preview');
  const revokeObjectURL = vi.fn();
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  try {
    const { container, unmount } = render(
      <LicenseAttachment content={btoa('%PDF-1.4')} contentType="application/pdf" title="注册证" />,
    );
    const preview = await screen.findByRole('img', { name: '注册证' });
    expect(preview.tagName).toBe('CANVAS');
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('link', { name: '下载 PDF' }).getAttribute('download')).toBe('注册证.pdf');
    expect(container.querySelector('a[target="_blank"]')).toBeNull();
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/license-preview');
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

it('edits and removes synced credentials with the snapshot revision', async () => {
  const synced = {
    id: 28, licenseNo: 'SPD-28', licenseName: null, hospitalId: null, hospitalName: '授权医院 A',
    supplierId: 12, supplierName: '供应商甲', drugId: 32, drugRef: '32', instanceId: 'hospital-a',
    productId: null, relatedProduct: '验收药品 · 10 mg', issueDate: null, expiryDate: '2030-01-01',
    attachmentName: '注册证.pdf', hasAttachment: true, status: null, remark: null,
    editable: true, revision: 'snapshot-rev', canSubmit: false,
  };
  vi.mocked(queryTypedLicenses).mockResolvedValue({ records: [synced], total: 1, current: 1, size: 25 });
  vi.mocked(saveTypedLicenseDraft).mockResolvedValue({ id: 9, revision: 'saved-revision' });
  vi.mocked(deleteTypedLicenseDraft).mockResolvedValue(undefined);
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText('证照类型'), { target: { value: 'DRUG_REGISTRATION' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  fireEvent.change(screen.getByLabelText('证照编号 *'), { target: { value: 'MCP-28' } });
  fireEvent.submit(screen.getByRole('button', { name: '保存' }).closest('form')!);
  await screen.findByText('证照已保存。');
  expect(saveTypedLicenseDraft).toHaveBeenCalledWith('DRUG_REGISTRATION',
    expect.objectContaining({ drugId: '32', licenseNo: 'MCP-28', revision: 'snapshot-rev' }), undefined, 28);
  fireEvent.click(await screen.findByRole('button', { name: '删除' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('证照资料已删除。');
  expect(deleteTypedLicenseDraft).toHaveBeenCalledWith('DRUG_REGISTRATION', 28, 'hospital-a', 'snapshot-rev');
});

it('shows a rejection before any certificate query and keeps it until rollback succeeds', async () => {
  const job = {
    instanceId: 'hospital-a', type: 'DRUG_REGISTRATION', licenseId: 31, licenseNo: 'REJECT-31',
    revision: 'rev-1', submissionKey: 'key-31', state: 'REJECTED' as const,
    scheduledAt: '2026-12-02T02:00:00Z', decisionReason: '附件不清晰', lastError: null,
  };
  vi.mocked(listLicenseSubmissions).mockResolvedValue([job]);
  vi.mocked(rollbackLicenseSubmission).mockRejectedValueOnce(new Error('回滚暂时失败'));
  const client = new QueryClient();
  const { rerender } = render(<QueryClientProvider client={client}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.mouseDown(screen.getByRole('tab', { name: '提交记录' }), { button: 0, ctrlKey: false });
  const submissions = await screen.findByRole('table', { name: '证照提交记录' });
  const rejectedRow = await within(submissions).findByRole('row', { name: /REJECT-31.*待回滚/ });
  expect(within(rejectedRow).getByRole('cell', { name: '附件不清晰' })).toBeTruthy();
  expect(queryTypedLicenses).not.toHaveBeenCalled();
  fireEvent.click(within(rejectedRow).getByRole('button', { name: '回滚此证照' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('回滚暂时失败');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.getByRole('region', { name: '待回滚证照' })).toBeTruthy();
  vi.mocked(rollbackLicenseSubmission).mockResolvedValueOnce(undefined);
  vi.mocked(listLicenseSubmissions).mockResolvedValue([{ ...job, state: 'ROLLED_BACK' }]);
  fireEvent.click(screen.getByRole('button', { name: '回滚此证照' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('已完成回滚。');
  expect(screen.queryByRole('region', { name: '待回滚证照' })).toBeNull();
  expect(within(submissions).getByRole('row', { name: /REJECT-31.*已回滚/ })).toBeTruthy();
  expect(within(submissions).queryByRole('button', { name: '回滚此证照' })).toBeNull();
  expect(queryTypedLicenses).not.toHaveBeenCalled();
  rerender(<QueryClientProvider client={client}><LicenseManagement /></QueryClientProvider>);
  expect(screen.queryByRole('table', { name: '证照提交记录' })).toBeNull();
});

it('queues the selected Beijing time without treating it as an SPD receipt', async () => {
  vi.mocked(submitTypedLicenseDraft).mockResolvedValue({ submissionKey: 'scheduled-9', state: 'QUEUED', scheduledAt: '2099-01-01T01:30:00Z' });
  vi.mocked(queryTypedLicenses).mockResolvedValue({
    records: [{
      id: 9, licenseNo: 'SCHEDULE-9', licenseName: null, hospitalId: null, hospitalName: '授权医院 A',
      supplierId: 12, drugId: 0, instanceId: 'hospital-a', productId: null, relatedProduct: null,
      issueDate: null, expiryDate: '2099-01-01', attachmentName: null, hasAttachment: true,
      status: null, remark: null, editable: true, revision: 'rev-1',
    }],
    total: 1, current: 1, size: 25,
  });
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  fireEvent.mouseDown(screen.getByRole('tab', { name: '草稿箱' }), { button: 0, ctrlKey: false });
  fireEvent.change(screen.getByLabelText('证照类型'), { target: { value: 'BUSINESS' } });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  fireEvent.click(await screen.findByRole('button', { name: '提交院方' }));
  fireEvent.click(screen.getByRole('radio', { name: '定时发送' }));
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('请选择晚于当前时间的发送时间');
  expect(submitTypedLicenseDraft).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('计划发送时间（北京时间）'), { target: { value: '2099-01-01T09:30' } });
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await screen.findByText('待发送。申报号 scheduled-9');
  expect(submitTypedLicenseDraft).toHaveBeenCalledWith('BUSINESS', 9, 'hospital-a', 'rev-1',
    '2099-01-01T09:30:00+08:00');
});

it('paginates submission records independently and accepts a page number jump', async () => {
  vi.mocked(listLicenseSubmissions).mockResolvedValue(Array.from({ length: 36 }, (_, index) => ({
    instanceId: 'hospital-a', type: 'BUSINESS', licenseId: index + 1, licenseNo: `SUBMISSION-${index + 1}`,
    revision: 'rev-1', submissionKey: `key-${index + 1}`, state: 'PENDING' as const,
    scheduledAt: '2026-12-02T02:00:00Z', decisionReason: null, lastError: null,
  })));
  render(<QueryClientProvider client={new QueryClient()}><LicenseManagement canManage /></QueryClientProvider>);
  expect(screen.queryByRole('table', { name: '证照提交记录' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: '提交记录' }), { button: 0, ctrlKey: false });
  await screen.findByText('SUBMISSION-1');
  expect(screen.queryByText('SUBMISSION-31')).toBeNull();
  fireEvent.change(screen.getByLabelText('跳转页码'), { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: '跳转' }));
  expect(screen.getByText('SUBMISSION-31')).toBeTruthy();
  expect(screen.queryByText('SUBMISSION-1')).toBeNull();
});
