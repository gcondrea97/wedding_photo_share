import { useEffect, useState } from 'react';

export function PasswordLogin() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="password-login" onSubmit={async event => {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get('password');
    setBusy(true);
    try {
      const result = await fetch('/api/auth/password', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' }, body: JSON.stringify({ password }) });
      if (result.ok) return window.location.replace('/admin');
      setError(result.status === 429 ? 'Prea multe încercări. Așteaptă un minut.' : 'Autentificarea nu a reușit.');
    } catch { setError('Verifică conexiunea și încearcă din nou.'); }
    finally { setBusy(false); }
  }}>
    <label>Parola de administrare<input type="password" name="password" autoComplete="current-password" required /></label>
    {error && <p role="alert">{error}</p>}
    <button className="button" disabled={busy}>Intră în cont</button>
  </form>;
}

const labels = {
  idle: 'Transferul nu a început', running: 'Transfer în curs', paused: 'Transfer în pauză',
  complete: 'Ultimul transfer s-a încheiat', error: 'Transfer întrerupt. Verifică raportul și accesul la Drive.',
};
type Status = {
  state: keyof typeof labels; files: number; bytes: number; done: number; copied: number;
  remaining: number; waiting: number; retries: number; lastBackup: number; active: number;
};
const size = (n: number) => (n / 1e6).toLocaleString('ro-RO', { maximumFractionDigits: 2 }) + ' MB';

export function LocalStoragePanel({ connected }: { connected?: boolean }) {
  const [info, setInfo] = useState<Status>();
  const [warning, setWarning] = useState('');
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/admin/transfer', { signal: controller.signal });
        if (response.status === 401) return window.location.replace('/admin');
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) { setInfo(data); setUnavailable(false); }
      } catch { if (!controller.signal.aborted) setUnavailable(true); }
    }
    void read();
    const timer = setInterval(read, 5000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [busy]);

  async function act(action: string) {
    setBusy(true);
    setWarning('');
    try {
      const response = await fetch('/api/admin/transfer/' + action, {
        method: 'POST', headers: { 'X-Admin-Request': '1' },
      });
      if (response.status === 507) setWarning('Spațiu insuficient în Drive.');
      else if (!response.ok) setWarning('Verifică accesul la Drive și starea transferului.');
    } catch { setWarning('Verifică conexiunea și reîncearcă.'); }
    finally { setBusy(false); }
  }
  if (unavailable) return <p role="alert">Starea discului nu este disponibilă.</p>;
  if (!info) return <p>Verificăm discul local…</p>;
  const resume = info.state === 'paused' || info.state === 'error';
  return <section className="local-transfer">
    <strong>{size(info.bytes)} în originale · {size(info.remaining)} disponibili pe disc</strong>
    {info.remaining < 10e9 && <p role="alert">Mai sunt sub 10 GB disponibili. Verifică discul.</p>}
    {Date.now() - info.lastBackup > 30 * 60_000
      ? <p role="alert">Nu există o copie de siguranță confirmată în ultimele 30 de minute.</p>
      : <p>Ultima copie de siguranță · {new Date(info.lastBackup).toLocaleString('ro-RO')}</p>}
    <a href="/api/admin/guestbook.csv" download>Descarcă mesajele CSV</a>
    <h2>Google Drive</h2>
    <p>Originalele rămân pe laptop. Fiecare transfer include și mesajele private și raportul CSV.</p>
    {connected === undefined && <p>Conexiunea la Drive se poate configura ulterior pe server.</p>}
    {connected && <>
      <strong aria-live="polite">{labels[info.state]}</strong>
      <progress aria-label="Volum copiat" max={info.bytes || 1} value={info.copied} />
      <p>{info.done} din {info.files} fișiere verificate · {size(info.copied)} din {size(info.bytes)}</p>
      {info.waiting > 0 && <p>{info.waiting} fișiere pentru următoarea sincronizare.</p>}
      {info.retries > 0 && <p>{info.retries} fișiere de reîncercat.</p>}
      {resume && info.active > 0 && <p>Se finalizează fișierul curent…</p>}
      <div className="transfer-actions">
        {info.state === 'running'
          ? <button className="button" disabled={busy} onClick={() => act('pause')}>Pauză</button>
          : resume ? <button className="button" disabled={busy || !!info.active} onClick={() => act('resume')}>Reia transferul</button>
          : <>
            <button className="button" disabled={busy} onClick={() => act('start')}>Copiază în Drive</button>
            {info.done > 0 && <button className="button" disabled={busy} onClick={() => act('verify')}>Verifică și sincronizează</button>}
          </>}
        <a href="/api/admin/transfer.csv" download>Raport CSV</a>
      </div>
      {warning && <p role="alert">{warning}</p>}
    </>}
  </section>;
}
