import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, clearAuthToken, requestBlob, setAuthToken } from './api';
afterEach(() => { clearAuthToken(); vi.unstubAllGlobals(); });

it('downloads complete bytes with authorization header and decoded filename', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3, 4]), {
    headers: { 'Content-Disposition': "attachment; filename*=UTF-8''%E6%B5%8B%E8%AF%95%E5%90%88%E5%90%8C.pdf" },
  }));
  vi.stubGlobal('fetch', fetchMock); setAuthToken('TEST-ONLY-ACCESS-TOKEN');
  const result = await requestBlob('/spd-instances/test/drugs/49/contracts/1/content');
  expect(result.fileName).toBe('测试合同.pdf'); expect(result.blob.size).toBe(4);
  const call = fetchMock.mock.calls[0]; if (!call) throw new Error('Download was not requested');
  expect(call[0]).not.toContain('TEST-ONLY-ACCESS-TOKEN');
  expect(new Headers(call[1].headers).get('Authorization')).toBe('Bearer TEST-ONLY-ACCESS-TOKEN');
  expect(call[1].credentials).toBe('include');
});

it('preserves file authorization failures', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: '无权下载' }), { status: 403 })));
  await expect(requestBlob('/test/content')).rejects.toMatchObject({ status: 403, message: '无权下载' } satisfies Partial<ApiError>);
});

it('does not return a partial file as a successful download', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, headers: new Headers(), blob: vi.fn().mockRejectedValue(new TypeError('incomplete response')) }));
  await expect(requestBlob('/test/content')).rejects.toThrow('incomplete response');
});
