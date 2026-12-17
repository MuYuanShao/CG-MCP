import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, configureAuthRecovery, requestBlob, requestFormData, requestJson, setAuthToken } from './api';
import { clearSession, getStoredAuthUser, refreshAuth } from '../services/auth';

const user = { token: 'replacement', accountId: '9007199254740993', username: 'testMCP', role: 'SUPPLIER', permissions: ['drugs:read'] };
const { token: _token, ...storedUser } = user;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const expired = () => json({ code: 'TOKEN_EXPIRED', message: '登录凭证已过期' }, 401);
const fetchMock = vi.fn<typeof fetch>();
let unregister = () => {};
let onExpired = vi.fn();
const authorization = (init?: RequestInit) => new Headers(init?.headers).get('Authorization');

beforeEach(() => {
  clearSession();
  sessionStorage.setItem('spd_auth_user', JSON.stringify(storedUser));
  setAuthToken('expired');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  onExpired = vi.fn(() => clearSession());
  unregister = configureAuthRecovery(async () => { await refreshAuth(); }, onExpired);
});
afterEach(() => { unregister(); clearSession(); vi.unstubAllGlobals(); });

it('refreshes a rejected token with the HttpOnly cookie and retries the original request', async () => {
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(json({ data: ['医院'] }));
  expect((await requestJson('/master-data/hospitals')).data).toEqual(['医院']);
  expect(String(fetchMock.mock.calls[1]![0])).toMatch(/\/auth\/refresh$/);
  expect(fetchMock.mock.calls[1]![1]?.credentials).toBe('include');
  expect(fetchMock.mock.calls[1]![1]?.body).toBe(JSON.stringify({ expectedAccountId: user.accountId }));
  expect(authorization(fetchMock.mock.calls[2]![1])).toBe('Bearer replacement');
  expect(getStoredAuthUser()).toEqual(storedUser);
});

it('rejects a different account returned by refresh before replaying an old write', async () => {
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: {
    ...user, accountId: '9007199254740992', token: 'another-account',
  } }));

  await expect(requestJson('/apply', { method: 'POST', body: '{"id":1}' })).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onExpired).toHaveBeenCalledTimes(1);
  expect(getStoredAuthUser()).toBeNull();
});

it('shares one rotating refresh across concurrent expired requests', async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementation(async (path, init) => {
    if (String(path).endsWith('/auth/refresh')) return new Promise<Response>(resolve => { finish = resolve; });
    return authorization(init) === 'Bearer expired' ? expired() : json({ data: String(path) });
  });
  const requests = [requestJson('/master-data/hospitals'), requestJson('/master-data/suppliers')];
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  finish(json({ data: user }));
  await Promise.all(requests);
  expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith('/auth/refresh'))).toHaveLength(1);
  expect(onExpired).not.toHaveBeenCalled();
});

it('reuses the new token when an old-token rejection arrives after refresh completed', async () => {
  let release!: (response: Response) => void;
  fetchMock.mockImplementation(async (path, init) => {
    if (String(path).endsWith('/auth/refresh')) return json({ data: user });
    if (String(path).endsWith('/slow') && authorization(init) === 'Bearer expired') return new Promise<Response>(resolve => { release = resolve; });
    return authorization(init) === 'Bearer expired' ? expired() : json({ data: 'ok' });
  });
  const slow = requestJson('/slow');
  await requestJson('/fast');
  release(expired());
  await slow;
  expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith('/auth/refresh'))).toHaveLength(1);
});

it('expires the local session once when the refresh cookie is invalid', async () => {
  sessionStorage.setItem('spd_auth_user', JSON.stringify(user));
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ code: 'TOKEN_INVALID', message: '刷新凭证无效' }, 401));
  await expect(requestJson('/master-data/hospitals')).rejects.toMatchObject({ status: 401 });
  expect(onExpired).toHaveBeenCalledTimes(1);
  expect(getStoredAuthUser()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('stops after one refresh if the replacement token is also rejected', async () => {
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(expired());
  await expect(requestJson('/master-data/hospitals')).rejects.toBeInstanceOf(ApiError);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(onExpired).toHaveBeenCalledTimes(1);
});

it.each([403, 500])('does not repeat a business submission rejected with HTTP %s', async status => {
  fetchMock.mockResolvedValueOnce(json({ code: 'BUSINESS_ERROR', message: '失败' }, status));
  await expect(requestJson('/apply', { method: 'POST', body: '{"id":1}' })).rejects.toMatchObject({ status });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(onExpired).not.toHaveBeenCalled();
});

it('does not intercept remote authentication errors or incorrect login passwords', async () => {
  fetchMock.mockResolvedValueOnce(json({ code: 'SPD_TOKEN_INVALID', message: '实例鉴权失败' }, 401)).mockResolvedValueOnce(expired());
  await expect(requestJson('/remote')).rejects.toMatchObject({ status: 401 });
  await expect(requestJson('/auth/login', { method: 'POST' })).rejects.toMatchObject({ status: 401 });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onExpired).not.toHaveBeenCalled();
});

it('lets the user retry a temporary refresh network failure without losing the session', async () => {
  fetchMock.mockResolvedValueOnce(expired()).mockRejectedValueOnce(new TypeError('network unavailable'));
  await expect(requestJson('/hospitals')).rejects.toThrow('network unavailable');
  expect(onExpired).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(json({ data: 'ok' }));
  expect((await requestJson('/hospitals')).data).toBe('ok');
});

it('retries an authentication-rejected upload with the original file body', async () => {
  const form = new FormData();
  form.append('file', new Blob(['test']), 'test.txt');
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(json({ data: { accepted: true } }));
  await requestFormData('/upload', { method: 'POST', body: form });
  expect(fetchMock.mock.calls[0]![1]?.body).toBe(form);
  expect(fetchMock.mock.calls[2]![1]?.body).toBe(form);
  expect(new Headers(fetchMock.mock.calls[2]![1]?.headers).has('Content-Type')).toBe(false);
});

it('refreshes authenticated downloads as well', async () => {
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(new Response('export', { headers: { 'content-disposition': 'attachment; filename="drugs.csv"' } }));
  const result = await requestBlob('/export');
  expect(result.fileName).toBe('drugs.csv');
  expect(await result.blob.text()).toBe('export');
});

it('preserves the original submission body and idempotency key after authentication recovery', async () => {
  const body = JSON.stringify({ requestId: 'original-request', price: 10 });
  fetchMock.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json({ data: user })).mockResolvedValueOnce(json({ data: { accepted: true } }));
  await requestJson('/apply', { method: 'POST', body, headers: new Headers({ 'Idempotency-Key': 'original-key' }) });
  for (const index of [0, 2]) {
    expect(fetchMock.mock.calls[index]![1]?.body).toBe(body);
    expect(new Headers(fetchMock.mock.calls[index]![1]?.headers).get('Idempotency-Key')).toBe('original-key');
  }
});

it('does not replay a cancelled request or cancel another request sharing its refresh', async () => {
  const controller = new AbortController();
  let finish!: (response: Response) => void;
  fetchMock.mockImplementation(async (path, init) => {
    if (String(path).endsWith('/auth/refresh')) return new Promise<Response>(resolve => { finish = resolve; });
    return authorization(init) === 'Bearer expired' ? expired() : json({ data: 'ok' });
  });
  const cancelled = requestJson('/cancelled', { signal: controller.signal });
  const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  const survivor = requestJson('/survivor');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  controller.abort();
  finish(json({ data: user }));
  await rejection;
  expect((await survivor).data).toBe('ok');
  expect(fetchMock.mock.calls.filter(([path]) => String(path).endsWith('/cancelled'))).toHaveLength(1);
});

it('does not restore a session after logout while a refresh was pending', async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockResolvedValueOnce(expired()).mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  const request = requestJson('/hospitals');
  const rejected = expect(request).rejects.toThrow('登录状态已改变');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  clearSession();
  finish(json({ data: user }));
  await rejected;
  expect(getStoredAuthUser()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(onExpired).not.toHaveBeenCalled();
});
