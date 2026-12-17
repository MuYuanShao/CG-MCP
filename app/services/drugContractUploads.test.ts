import { afterEach, expect, it, vi } from 'vitest';
import { requestFormData, requestJson } from '../lib/api';
import { lookupContractUpload, uploadContract } from './drugContractUploads';

vi.mock('../lib/api', () => ({ requestFormData: vi.fn(), requestJson: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

it('bounds a stalled upload and makes only one request with the original key', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  vi.mocked(requestFormData).mockImplementation((_path, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(deadline.signal.reason), { once: true });
  }));
  const request = uploadContract('hospital', 49, 'original-key', new File(['test'], 'test.pdf'),
    '2029-01-01', undefined, '2027-12-31', '6');
  expect(timeout).toHaveBeenCalledWith(120000);
  deadline.abort(new DOMException('timeout', 'TimeoutError'));
  await expect(request).rejects.toThrow('上传超时');
  expect(requestFormData).toHaveBeenCalledTimes(1);
  expect(vi.mocked(requestFormData).mock.calls[0]?.[1]?.headers).toEqual({ 'Idempotency-Key': 'original-key' });
  const body = vi.mocked(requestFormData).mock.calls[0]?.[1]?.body as FormData;
  expect(body.get('returnDeadline')).toBe('2027-12-31');
  expect(body.get('nearExpiryReturnMonths')).toBe('6');
});

it('reports a stalled receipt query without converting it into a missing receipt', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  vi.mocked(requestJson).mockImplementation((_path, options) => new Promise((_resolve, reject) => {
    options!.signal!.addEventListener('abort', () => reject(deadline.signal.reason), { once: true });
  }));
  const request = lookupContractUpload('hospital', 49, 'original-key');
  expect(timeout).toHaveBeenCalledWith(40000);
  deadline.abort(new DOMException('timeout', 'TimeoutError'));
  await expect(request).rejects.toThrow('核实上传结果超时');
  expect(requestFormData).not.toHaveBeenCalled();
});
