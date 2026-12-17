import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AppContent from './AppContent';
import { requestJson } from './lib/api';
import { clearSession } from './services/auth';

vi.mock('./components/AppLayout', () => ({ default: ({ authUser }: { authUser: { username: string } }) =>
  <div>已登录：{authUser.username}<button onClick={() => { void requestJson('/master-data/hospitals').catch(() => {}); }}>加载医院</button></div> }));
vi.mock('./components/LoginPage', () => ({ default: ({ sessionMessage }: { sessionMessage?: string }) =>
  <div>登录页面{sessionMessage && <p role="alert">{sessionMessage}</p>}</div> }));

const user = { token: 'current', accountId: '23', username: 'testMCP', role: 'SUPPLIER', permissions: ['drugs:read'] };
const { token: _token, ...storedUser } = user;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const fetchMock = vi.fn<typeof fetch>();
let client: QueryClient;
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AppContent /></QueryClientProvider>);
}
beforeEach(() => {
  clearSession();
  sessionStorage.setItem('spd_auth_user', JSON.stringify(storedUser));
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); client.clear(); clearSession(); vi.unstubAllGlobals(); });

it('waits for cookie restoration before mounting business pages', async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  mount();
  expect(screen.getByRole('status').textContent).toBe('正在恢复登录状态…');
  expect(screen.queryByRole('button', { name: '加载医院' })).toBeNull();
  finish(json({ data: user }));
  await screen.findByText('已登录：testMCP');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('returns to login and clears cached business data when both credentials expire', async () => {
  fetchMock.mockResolvedValueOnce(json({ data: user }));
  mount();
  await screen.findByText('已登录：testMCP');
  client.setQueryData(['private-hospitals'], ['restricted data']);
  fetchMock.mockResolvedValueOnce(json({ code: 'TOKEN_EXPIRED', message: '登录凭证已过期' }, 401))
    .mockResolvedValueOnce(json({ code: 'TOKEN_INVALID', message: '刷新凭证无效' }, 401));
  fireEvent.click(screen.getByRole('button', { name: '加载医院' }));
  await screen.findByText('登录已过期，请重新登录。');
  expect(screen.getByText('登录页面')).toBeTruthy();
  expect(client.getQueryData(['private-hospitals'])).toBeUndefined();
  expect(sessionStorage.getItem('spd_auth_user')).toBeNull();
});

it('shows the login prompt if the saved session is already invalid on page reload', async () => {
  fetchMock.mockResolvedValueOnce(json({ code: 'TOKEN_INVALID', message: '刷新凭证无效' }, 401));
  mount();
  await screen.findByText('登录已过期，请重新登录。');
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  expect(sessionStorage.getItem('spd_auth_user')).toBeNull();
});

it('requires a fresh login when an older saved session cannot be bound to an account', async () => {
  const { accountId: _accountId, ...legacyUser } = storedUser;
  sessionStorage.setItem('spd_auth_user', JSON.stringify(legacyUser));
  mount();
  await screen.findByText('登录已过期，请重新登录。');
  expect(fetchMock).not.toHaveBeenCalled();
  expect(sessionStorage.getItem('spd_auth_user')).toBeNull();
});

it('lets retry recover a startup network failure without discarding the saved session', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(json({ data: user }));
  mount();
  await screen.findByText('无法恢复登录状态，请检查网络和后端服务后重试。');
  expect(sessionStorage.getItem('spd_auth_user')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('已登录：testMCP');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('offers a working return to login after a startup network failure', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('offline'));
  mount();
  await screen.findByText('无法恢复登录状态，请检查网络和后端服务后重试。');
  fireEvent.click(screen.getByRole('button', { name: '重新登录' }));
  await waitFor(() => expect(screen.getByText('登录页面')).toBeTruthy());
  expect(sessionStorage.getItem('spd_auth_user')).toBeNull();
});
