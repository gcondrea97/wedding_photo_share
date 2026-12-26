import { LocalStoragePanel, PasswordLogin } from './LocalAdmin.tsx';
import { Dashboard } from './Dashboard.tsx';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

export function AdminPage() {
  const [params] = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'setup' | 'login' | 'active' | 'error'>('loading');
  const [local, setLocal] = useState(false);
  const [email, setEmail] = useState('');
  const [driveConnected, setDriveConnected] = useState<boolean>();
  const [driveError, setDriveError] = useState(params.has('error'));
  const [connecting, setConnecting] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function checkSession() {
      try {
        const response = await fetch('/api/admin/session', { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted) return;
        setLocal(Boolean(data.local));
        if (response.status === 401) setStatus(data.configured ? 'login' : 'setup');
        else if (response.ok && data.email) {
          setEmail(data.email);
          setDriveConnected(data.driveConnected);
          setStatus('active');
        } else setStatus('error');
      } catch {
        if (!controller.signal.aborted) setStatus('error');
      }
    }
    void checkSession();
    return () => controller.abort();
  }, []);

  async function connectDrive() {
    setConnecting(true);
    try {
      const response = await fetch('/api/admin/drive/connect', { method: 'POST', headers: { 'X-Admin-Request': '1' } });
      if (!response.ok) throw new Error();
      const { url } = await response.json();
      window.location.assign(url);
    } catch {
      setDriveError(true);
      setConnecting(false);
    }
  }

  async function logout() {
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Admin-Request': '1' } });
      if (response.ok || response.status === 401) {
        window.location.replace('/admin');
        return;
      }
    } catch { /* Keep the retry button available. */ }
    setLogoutFailed(true);
  }

  return (
    <section className={status === 'active' ? 'admin-page' : 'status-panel'}>
      <h1>Administrare</h1>
      {status === 'loading' && <p>Verificăm accesul…</p>}
      {status === 'setup' && <p>Autentificarea cu Google nu este încă configurată.</p>}
      {status === 'error' && <>
        <p>Nu am putut verifica sesiunea.</p>
        <a className="button" href="/admin">Încearcă din nou</a>
      </>}
      {status === 'login' && local && <PasswordLogin />}
      {status === 'login' && !local && <>
        <p>{params.get('error') === 'denied' ? 'Acest cont nu are acces. Alege un alt cont Google.'
          : params.has('error') ? 'Autentificarea nu a reușit. Încearcă din nou.'
          : 'Folosește contul Google autorizat pentru album.'}</p>
        <a className="button" href="/api/auth/google">Continuă cu Google</a>
      </>}
      {status === 'active' && <>
        <div className="account">
          <span>{email}</span>
          <button className="button" onClick={logout}>Deconectare</button>
        </div>
        <Dashboard />
        {local && <LocalStoragePanel connected={driveConnected} />}
        {driveConnected !== undefined && <div>
          <p>{driveConnected ? 'Accesul la Google Drive a fost autorizat.'
            : 'Conectează Google Drive pentru a salva fotografiile și clipurile originale într-un dosar privat.'}</p>
          {driveError && <p role="alert">Conectarea nu a reușit. Alege contul autorizat pentru arhivare.</p>}
          <button className="button" disabled={connecting} onClick={connectDrive}>
            {driveConnected ? 'Reconectează Google Drive' : 'Conectează Google Drive'}
          </button>
        </div>}
        {logoutFailed && <p>Deconectarea nu a reușit. Încearcă din nou.</p>}
      </>}
    </section>
  );
}
