import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { clearSession, getStoredAuthUser, refreshAuth, type StoredUser } from './services/auth';
import { ApiError, configureAuthRecovery } from './lib/api';
import LoginPage from './components/LoginPage';
import AppLayout from './components/AppLayout';
import { Button } from './components/ui/button';

export default function AppContent() {
  const queryClient = useQueryClient();
  const [storedUser] = useState(() => getStoredAuthUser());
  const [authUser, setAuthUser] = useState<StoredUser | null>(null);
  const [restoring, setRestoring] = useState(!!storedUser);
  const [restoreError, setRestoreError] = useState('');
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [sessionMessage, setSessionMessage] = useState('');

  useEffect(() => {
    let active = true;
    const expire = () => {
      if (!active) return;
      clearSession();
      setAuthUser(null);
      setSessionMessage('登录已过期，请重新登录。');
      queryClient.clear();
    };
    const unregister = configureAuthRecovery(async () => {
      const user = await refreshAuth();
      if (active) setAuthUser(user);
    }, expire);
    if (storedUser) {
      refreshAuth().then(user => { if (active) setAuthUser(user); }).catch(error => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) expire();
        else setRestoreError('无法恢复登录状态，请检查网络和后端服务后重试。');
      }).finally(() => { if (active) setRestoring(false); });
    }
    return () => { active = false; unregister(); };
  }, [queryClient, storedUser, restoreAttempt]);

  if (restoring) return <p role="status" className="p-6">正在恢复登录状态…</p>;
  if (restoreError) return <div className="space-y-4 p-6"><p role="alert">{restoreError}</p>
    <Button onClick={() => { setRestoreError(''); setRestoring(true); setRestoreAttempt(n => n + 1); }}>重试</Button>
    <Button variant="outline" onClick={() => { clearSession(); setRestoreError(''); setAuthUser(null); queryClient.clear(); }}>重新登录</Button>
  </div>;
  if (!authUser) return <LoginPage sessionMessage={sessionMessage} onLoginSuccess={user => {
    setAuthUser(user); setSessionMessage(''); queryClient.clear();
  }} />;
  return <AppLayout authUser={authUser} onLogout={() => { setAuthUser(null); queryClient.clear(); }} />;
}
