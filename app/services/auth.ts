import { ApiError, clearAuthToken, requestJson, setAuthToken } from '../lib/api';

export type LoginResponse = {
  token: string;
  accountId: string;
  username: string;
  role: string;
  permissions: string[];
};

/** User info persisted across refreshes (never contains the access token). */
export type StoredUser = Omit<LoginResponse, 'token' | 'accountId'> & { accountId?: string };

let currentUser: StoredUser | null = null;

function storeUserInfo(data: LoginResponse) {
  const { token: _token, ...userInfo } = data;
  currentUser = userInfo;
  setAuthToken(_token);
  try {
    sessionStorage.setItem('spd_auth_user', JSON.stringify(userInfo));
  } catch {
    // sessionStorage may be unavailable (private browsing, etc.)
  }
}

let sessionVersion = 0;
let refreshFlight: Promise<LoginResponse> | undefined;

export function clearSession() {
  sessionVersion++;
  refreshFlight = undefined;
  currentUser = null;
  clearAuthToken();
  try {
    sessionStorage.removeItem('spd_auth_user');
  } catch {
    // ignore
  }
}

export async function login(username: string, password: string) {
  const result = await requestJson<LoginResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  clearSession();
  storeUserInfo(result.data);
  return result.data;
}

export function refreshAuth() {
  if (refreshFlight) return refreshFlight;
  const expectedAccountId = getStoredAuthUser()?.accountId;
  if (!expectedAccountId) return Promise.reject(new ApiError('请重新登录', 401));

  const version = sessionVersion;
  const flight = requestJson<LoginResponse>('/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ expectedAccountId }),
  }).then(result => {
    if (version !== sessionVersion) throw new Error('登录状态已改变');
    if (result.data.accountId !== expectedAccountId) throw new ApiError('登录账号已改变，请重新登录', 401);
    storeUserInfo(result.data);
    return result.data;
  }).finally(() => { if (refreshFlight === flight) refreshFlight = undefined; });
  refreshFlight = flight;
  return flight;
}

export async function logout() {
  clearSession();
  try {
    await requestJson<void>('/auth/logout', {
      method: 'POST',
    });
  } catch {
    // best-effort
  }
}

export function getStoredAuthUser(): StoredUser | null {
  if (currentUser) return currentUser;
  try {
    const raw = sessionStorage.getItem('spd_auth_user');
    if (!raw) return null;
    return JSON.parse(raw) as StoredUser;
  } catch {
    clearSession();
    return null;
  }
}
