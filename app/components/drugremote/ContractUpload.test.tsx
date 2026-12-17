import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { lookupContractUpload, uploadContract } from '../../services/drugContractUploads';
import ContractUpload from './ContractUpload';
vi.mock('../../services/drugContractUploads', () => ({ lookupContractUpload: vi.fn(), uploadContract: vi.fn() }));
vi.mock('../AppFeedback',()=>({useFeedback:()=>({notify:{success:vi.fn(),error:vi.fn()}})}));
beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function mount(allowed: boolean) { const view=render(<QueryClientProvider client={new QueryClient()}><ContractUpload instance="test-instance" drugId={49} ownerKey="test-owner" canUpload={allowed} onUploaded={() => {}} /></QueryClientProvider>); if(allowed)fireEvent.change(screen.getByLabelText('合同有效期'),{target:{value:'2028-01-01'}});return view; }
function file(text: string) { const bytes = new TextEncoder().encode(text); const value = new File([bytes], 'test.pdf', { type: 'application/pdf' }); Object.defineProperty(value, 'arrayBuffer', { value: async () => bytes.buffer }); return value; }

it('does not expose upload for a read-only identity', () => { mount(false); expect(screen.queryByLabelText('合同文件')).toBeNull(); expect(uploadContract).not.toHaveBeenCalled(); });
it('requires a contract expiry before preparing a new upload',async()=>{mount(true);fireEvent.change(screen.getByLabelText('合同有效期'),{target:{value:''}});fireEvent.change(screen.getByLabelText('合同文件'),{target:{files:[file('%PDF-TEST')]}});fireEvent.submit(screen.getByRole('button',{name:'上传合同'}).closest('form')!);await screen.findByText('请填写合同有效期。');expect(uploadContract).not.toHaveBeenCalled();});
it('uploads on LAN HTTP when crypto.subtle and randomUUID are absent',async()=>{vi.stubGlobal('crypto',{getRandomValues:webcrypto.getRandomValues.bind(webcrypto)});vi.mocked(uploadContract).mockRejectedValue(new ApiError('D05测试拒绝',400));mount(true);fireEvent.change(screen.getByLabelText('合同文件'),{target:{files:[file('%PDF-LAN-TEST')]}});fireEvent.click(screen.getByRole('button',{name:'上传合同'}));await screen.findByText('D05测试拒绝');expect(uploadContract).toHaveBeenCalledTimes(1);expect(vi.mocked(uploadContract).mock.calls[0]![2]).toMatch(/^[a-f0-9-]{36}$/);expect(JSON.parse(sessionStorage.getItem('spd-contract-upload:test-owner:test-instance:49')!).sha256).toHaveLength(64);});

it('restores a confirmed rejection after reopening and uploads corrections under a new key', async () => {
  vi.mocked(uploadContract).mockRejectedValue(new ApiError('验收拒绝', 400));
  const view = mount(true);
  fireEvent.change(screen.getByLabelText('合同有效期'), { target: { value: '2028-01-01' } });
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [file('%PDF-ORIGINAL')] } });
  fireEvent.click(screen.getByRole('button', { name: '上传合同' }));
  await screen.findByRole('button', { name: '修改后重新上传' });
  const oldKey = vi.mocked(uploadContract).mock.calls[0]![2];
  view.unmount();
  mount(true);
  fireEvent.click(await screen.findByRole('button', { name: '修改后重新上传' }));
  const expiry = screen.getByLabelText('合同有效期') as HTMLInputElement;
  expect(expiry.value).toBe('2028-01-01');
  fireEvent.change(expiry, { target: { value: '2028-02-01' } });
  const corrected = file('%PDF-CORRECTED');
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [corrected] } });
  fireEvent.click(screen.getByRole('button', { name: '上传合同' }));
  await waitFor(() => expect(uploadContract).toHaveBeenCalledTimes(2));
  const [, , nextKey, sentFile, sentExpiry] = vi.mocked(uploadContract).mock.calls[1]!;
  expect(nextKey).not.toBe(oldKey);
  expect(sentFile).toBe(corrected);
  expect(sentExpiry).toBe('2028-02-01');
  expect(lookupContractUpload).not.toHaveBeenCalled();
});

it.each(['revoke', 'close'])('stops preparing a contract if the user action is %s', async action => {
  const client = new QueryClient();
  const form = (allowed: boolean) => <QueryClientProvider client={client}>
    <ContractUpload instance="test-instance" drugId={49} ownerKey="test-owner" canUpload={allowed} onUploaded={() => {}} />
  </QueryClientProvider>;
  const view = render(form(true));
  fireEvent.change(screen.getByLabelText('合同有效期'),{target:{value:'2028-01-01'}});
  const bytes = new TextEncoder().encode('%PDF-TEST');
  const original = new File([bytes], 'test.pdf', { type: 'application/pdf' });
  let finishRead!: (value: ArrayBuffer) => void;
  const read = vi.fn(() => new Promise<ArrayBuffer>(resolve => { finishRead = resolve; }));
  Object.defineProperty(original, 'arrayBuffer', { value: read });
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [original] } });
  fireEvent.change(screen.getByLabelText('合同有效期'),{target:{value:'2028-01-01'}});
  const button = screen.getByRole('button', { name: '上传合同' });
  act(() => {
    fireEvent.submit(button.closest('form')!);
    fireEvent.submit(button.closest('form')!);
  });
  expect(read).toHaveBeenCalledTimes(1);
  if (action === 'revoke') view.rerender(form(false));
  else view.unmount();
  await act(async () => { finishRead(bytes.buffer); });
  expect(uploadContract).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('spd-contract-upload:test-owner:test-instance:49')).toBeNull();
});

it('keeps the original upload number when permission is revoked during a retry lookup', async () => {
  const client = new QueryClient();
  const form = (allowed: boolean) => <QueryClientProvider client={client}>
    <ContractUpload instance="test-instance" drugId={49} ownerKey="test-owner" canUpload={allowed} onUploaded={() => {}} />
  </QueryClientProvider>;
  vi.mocked(uploadContract).mockRejectedValueOnce(new ApiError('上传结果待核实', 503));
  const view = render(form(true));
  fireEvent.change(screen.getByLabelText('合同有效期'),{target:{value:'2028-01-01'}});
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [file('%PDF-ORIGINAL-TEST')] } });
  fireEvent.click(screen.getByRole('button', { name: '上传合同' }));
  await screen.findByText('上传结果待核实');
  const key = vi.mocked(uploadContract).mock.calls[0]![2];
  let finishLookup!: (error: Error) => void;
  vi.mocked(lookupContractUpload).mockReturnValueOnce(new Promise((_resolve, reject) => { finishLookup = reject; }));
  fireEvent.click(screen.getByRole('button', { name: '原号原文件重试' }));
  await waitFor(() => expect(lookupContractUpload).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(lookupContractUpload).mock.calls[0]![3];
  view.rerender(form(false));
  expect(signal?.aborted).toBe(true);
  await act(async () => { finishLookup(new ApiError('not found', 404)); });
  expect(uploadContract).toHaveBeenCalledTimes(1);
  const saved = JSON.parse(sessionStorage.getItem('spd-contract-upload:test-owner:test-instance:49')!);
  expect(saved.key).toBe(key);
  expect(saved.uncertain).toBe(true);
});

it('keeps original-file recovery available until a later lookup confirms acceptance', async () => {
  vi.mocked(uploadContract).mockRejectedValueOnce(new ApiError('上传结果待核实', 503));
  const view = mount(true);
  const original = file('%PDF-ORIGINAL-TEST');
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [original] } });
  fireEvent.click(screen.getByRole('button', { name: '上传合同' }));
  await screen.findByText('上传结果待核实');
  const key = vi.mocked(uploadContract).mock.calls[0]![2];
  view.unmount();
  mount(true);
  const pending = { id: 'test', uploadKey: key, contractId: null, fileName: 'test.pdf',
    fileSize: original.size, expiryDate: '', accepted: false, available: false };
  vi.mocked(lookupContractUpload).mockResolvedValue(pending);
  fireEvent.click(screen.getByRole('button', { name: '按原上传号核实' }));
  await screen.findByText('上传仍待核实。');
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [original] } });
  fireEvent.click(screen.getByRole('button', { name: '原号原文件重试' }));
  await waitFor(() => expect(lookupContractUpload).toHaveBeenCalledTimes(2));
  expect(uploadContract).toHaveBeenCalledTimes(1);
  await waitFor(() => expect((screen.getByRole('button', { name: '按原上传号核实' }) as HTMLButtonElement).disabled).toBe(false));
  vi.mocked(lookupContractUpload).mockResolvedValueOnce({ ...pending, accepted: true, available: true, contractId: 1 });
  fireEvent.click(screen.getByRole('button', { name: '按原上传号核实' }));
  await screen.findByText(/SPD已保存合同/);
  expect(screen.queryByRole('button', { name: '原号原文件重试' })).toBeNull();
  expect(vi.mocked(lookupContractUpload).mock.calls.every(call => call[2] === key)).toBe(true);
});

it('preserves key and rejects changing the file while result is uncertain', async () => {
  vi.mocked(uploadContract).mockRejectedValue(new ApiError('上传结果待核实', 503));
  vi.mocked(lookupContractUpload).mockRejectedValue(new ApiError('not found', 404));
  mount(true); const original = file('%PDF-ORIGINAL-TEST');
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [original] } });
  fireEvent.click(screen.getByRole('button', { name: '上传合同' }));
  await screen.findByText('上传结果待核实');
  const first = vi.mocked(uploadContract).mock.calls[0]; if (!first) throw new Error('Initial upload not captured');
  expect(screen.queryByRole('button', { name: '开始另一份上传' })).toBeNull();
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [file('%PDF-CHANGED-TEST')] } });
  fireEvent.click(screen.getByRole('button', { name: '原号原文件重试' }));
  await screen.findByText(/原上传结果未核实，只能选择/); expect(uploadContract).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('合同文件'), { target: { files: [original] } });
  fireEvent.click(screen.getByRole('button', { name: '原号原文件重试' }));
  await waitFor(() => expect(uploadContract).toHaveBeenCalledTimes(2));
  expect(vi.mocked(uploadContract).mock.calls[1]?.slice(0, 5)).toEqual(first.slice(0, 5));
  await waitFor(() => expect((screen.getByRole('button', { name: '原号原文件重试' }) as HTMLButtonElement).disabled).toBe(false));
  vi.mocked(uploadContract).mockRejectedValueOnce(new ApiError('暂时无上传权限', 403));
  fireEvent.click(screen.getByRole('button', { name: '原号原文件重试' }));
  await screen.findByText('暂时无上传权限');
  expect(screen.queryByRole('button', { name: '开始另一份上传' })).toBeNull();
  await waitFor(() => expect((screen.getByRole('button', { name: '按原上传号核实' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '按原上传号核实' }));
  await screen.findByText(/暂未查到上传结果，不能据此判定失败/);
  const stored = JSON.parse(sessionStorage.getItem('spd-contract-upload:test-owner:test-instance:49')!);
  expect(stored.key).toBe(first[2]); expect(stored.sha256).toHaveLength(64); expect(stored.bytes).toBeUndefined();
});
