import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Heart, RefreshCw } from 'lucide-react';
import { MediaViewer } from '../components/GalleryGrid.tsx';
import type { GalleryItem } from '../../shared/gallery.ts';
import './dashboard.css';

type Stats = {
  photos: number; videos: number; messages: number;
  closed: boolean; uploadsEnabled: boolean; galleryEnabled: boolean;
  coupleNames: string | null; weddingDate: string | null; hasInvitation: boolean; production: boolean;
  jobs: { kind: string; pending: number; failed: number; rejected: number; retrying: number }[];
};
type StorageInfo = { status: string; remaining?: number | null };
type Entry = { id: string; name: string | null; createdAt: string };
type Media = Entry & { status: string; hidden: number; kind: GalleryItem['kind']; driveId: string | null };
type Message = Entry & { message: string };
type Results<T> = { items: T[]; hasMore: boolean };
const tabs = { overview: 'Eveniment', media: 'Fișiere', messages: 'Mesaje', qr: 'Cod QR' };
const jobs: Record<string, string> = { preview: 'Previzualizări', archive: 'Google Drive', sheet: 'Google Sheets' };

function useData<T>(path: string, version: number): { value?: T; error?: string } {
  const [result, setResult] = useState<{ path: string; value?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch('/api/admin/' + path, { signal: controller.signal });
        if (response.status === 401) return window.location.replace('/admin');
        if (!response.ok) throw new Error();
        const value = await response.json();
        if (!controller.signal.aborted) setResult({ path, value });
      } catch {
        if (!controller.signal.aborted) setResult({ path, error: 'Date indisponibile. Încearcă din nou.' });
      }
    }
    void read();
    return () => controller.abort();
  }, [path, version]);
  return result?.path === path ? result : {};
}

function Storage({ version }: { version: number }) {
  const { value, error } = useData<StorageInfo>('storage', version);
  if (!value) return <p>{error || 'Verificăm spațiul disponibil…'}</p>;
  return <p>{value.status === 'local' ? 'Fișierele sunt păstrate local.'
    : value.status === 'unconnected' ? 'Google Drive nu este conectat.'
    : value.remaining == null ? 'Google Drive nu indică o limită de spațiu.'
    : (value.remaining / 1e9).toLocaleString('ro-RO', { maximumFractionDigits: 2 }) + ' GB disponibili în Google Drive.'}</p>;
}

function Sign({ stats }: { stats: Stats }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!stats.hasInvitation) return <p>Configurează linkul invitației înainte de a genera codul QR.</p>;
  return <>
    {!stats.production && <p role="status">Cod pentru teste. Generează afișul final pe domeniul permanent al nunții.</p>}
    {failed && <p role="alert">Codul QR nu s-a putut genera.</p>}
    <div className="sign-tools">
      <a href="/api/admin/qr?format=png" download="album.png">Descarcă PNG</a>
      <a href="/api/admin/qr?format=svg" download="album.svg">Descarcă SVG</a>
      <button disabled={!ready} onClick={() => window.print()}>Tipărește A5</button>
    </div>
    <article className="wedding-sign">
      <Heart aria-hidden="true" />
      <h2>{stats.coupleNames || 'Amintiri de la nuntă'}</h2>
      {stats.weddingDate && <time>{new Date(stats.weddingDate).toLocaleDateString('ro-RO',
        { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</time>}
      <img src="/api/admin/qr?format=svg" alt="Cod QR pentru albumul nunții"
        onLoad={() => setReady(true)} onError={() => setFailed(true)} />
      <h3>Ajută-ne să păstrăm fiecare amintire</h3>
      <p>Scanează codul QR și încarcă fotografiile și videoclipurile tale de la nuntă.</p>
      <p>Îți mulțumim că faci parte din povestea noastră!</p>
      {!stats.production && <b>Exemplar de test</b>}
    </article>
  </>;
}

type Patch = (path: string, changes: Record<string, boolean>) => Promise<void>;
function Collection({ type, version, patch, busy }: {
  type: 'messages' | 'media'; version: number; patch: Patch; busy: boolean;
}) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<GalleryItem>();
  const { value, error } = useData<Results<Media | Message>>(type + '?page=' + page, version);
  if (!value) return <p>{error || 'Se încarcă…'}</p>;
  return <>
    {!value.items.length && <p>{type === 'media' ? 'Încă nu sunt fișiere.' : 'Încă nu sunt mesaje.'}</p>}
    <ul className={'admin-' + type}>
      {value.items.map(item => {
        if ('message' in item) return <li key={item.id}>
          <strong>{item.name || 'Anonim'}</strong>
          <time>{new Date(item.createdAt).toLocaleString('ro-RO')}</time>
          <p>{item.message}</p>
        </li>;
        const path = 'media/' + item.id;
        const thumbnailUrl = '/api/admin/' + path + '/thumbnail';
        return <li key={item.id}>
          {item.status === 'ready' ? <button className="admin-thumb" aria-label={'Deschide ' + item.name}
            onClick={() => setSelected({ ...item, thumbnailUrl, previewUrl: '/api/admin/' + path + '/preview' })}>
            <img src={thumbnailUrl} loading="lazy" alt="" />
            {item.kind === 'video' && <span>Video</span>}
          </button> : <p>{item.status === 'pending' ? 'În procesare' : 'Previzualizare indisponibilă'}</p>}
          <span>{item.name}</span>
          {item.driveId && <a target="_blank" rel="noreferrer"
            href={'https://drive.google.com/open?id=' + encodeURIComponent(item.driveId)}>Original în Drive</a>}
          <button disabled={busy} onClick={() => patch(path, { hidden: !item.hidden })}>
            {item.hidden ? 'Arată în galerie' : 'Ascunde din galerie'}
          </button>
        </li>;
      })}
    </ul>
    {(page > 1 || value.hasMore) && <div className="sign-tools">
      <button disabled={page === 1} onClick={() => setPage(page - 1)}><ArrowLeft />Înapoi</button>
      <span>{page}</span>
      <button disabled={!value.hasMore} onClick={() => setPage(page + 1)}>Înainte<ArrowRight /></button>
    </div>}
    {selected && <MediaViewer item={selected} onClose={() => setSelected(undefined)} />}
  </>;
}

export function Dashboard() {
  const [tab, setTab] = useState<keyof typeof tabs>('overview');
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { value: stats, error } = useData<Stats>('stats', version);
  const refresh = () => setVersion(v => v + 1);
  const patch: Patch = async (path, changes) => {
    setBusy(true);
    setFailed(false);
    try {
      const result = await fetch('/api/admin/' + path, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' }, body: JSON.stringify(changes) });
      if (result.status === 401) return window.location.replace('/admin');
      if (!result.ok) throw new Error();
      refresh();
    } catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <div className="dashboard">
    <nav aria-label="Administrare">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key =>
        <button key={key} aria-pressed={tab === key} onClick={() => { setTab(key); refresh(); }}>{tabs[key]}</button>)}
      <button onClick={refresh} aria-label="Actualizează"><RefreshCw size={18} /></button>
    </nav>
    {failed && <p role="alert">Modificarea nu a fost salvată. Încearcă din nou.</p>}
    {!stats ? <p>{error || 'Se încarcă…'}</p> : tab === 'overview' ? <>
      <dl className="totals">
        <div><dt>Fotografii</dt><dd>{stats.photos}</dd></div>
        <div><dt>Clipuri</dt><dd>{stats.videos}</dd></div>
        <div><dt>Mesaje</dt><dd>{stats.messages}</dd></div>
      </dl>
      <h2>Accesul invitaților</h2>
      {stats.closed && <p>Perioada pentru invitați s-a încheiat.</p>}
      {(['uploadsEnabled', 'galleryEnabled'] as const).map(key =>
        <label key={key}><input type="checkbox" checked={stats[key]} disabled={busy || stats.closed}
          onChange={() => patch('settings', { [key]: !stats[key] })} />
          {key === 'uploadsEnabled' ? 'Permite încărcarea fișierelor' : 'Arată galeria invitaților'}
        </label>)}
      <h2>Stocare și sincronizare</h2>
      <Storage version={version} />
      {stats.jobs.length === 0 && <p>Nu sunt operațiuni în așteptare.</p>}
      {stats.jobs.map(job => <p key={job.kind}><strong>{jobs[job.kind] || job.kind}</strong> · {job.pending} în lucru
        {' · '}{job.retrying} la reîncercare · {job.failed} eșuate
        {job.rejected > 0 && ` · ${job.rejected} fișiere incompatibile`}</p>)}
      {stats.jobs.some(job => job.failed || job.retrying) &&
        <button className="button" disabled={busy} onClick={() => patch('jobs/retry', {})}>Reîncearcă operațiunile</button>}
    </> : tab === 'qr' ? <Sign stats={stats} /> :
      <Collection key={tab} type={tab} version={version} patch={patch} busy={busy} />}
  </div>;
}
