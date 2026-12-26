import { AdminPage } from './pages/AdminPage.tsx';
import { StrictMode, useEffect, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { GuestLayout } from './components/GuestLayout.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { UploadPage } from './pages/UploadPage.tsx';
import { GalleryPage } from './pages/GalleryPage.tsx';
import { GuestbookPage } from './pages/GuestbookPage.tsx';
import { SuccessPage } from './pages/SuccessPage.tsx';
import type { GuestEvent } from './pages/HomePage.tsx';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-ext-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-ext-600.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-ext-500.css';
import './styles.css';

type GuestState =
  | { kind: 'open'; event: GuestEvent }
  | { kind: 'loading' | 'invitation' | 'closed' | 'error' };

function GuestPage() {
  const { pathname } = useLocation();
  const closedPage = pathname === '/closed';
  const [state, setState] = useState<GuestState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (closedPage) return;
    const controller = new AbortController();
    async function loadEvent() {
      try {
        const response = await fetch('/api/event', { signal: controller.signal });
        if (response.ok) {
          const event: GuestEvent = await response.json();
          setState({ kind: 'open', event });
        } else {
          setState({ kind: response.status === 401 ? 'invitation' : response.status === 410 ? 'closed' : 'error' });
        }
      } catch {
        if (!controller.signal.aborted) setState({ kind: 'error' });
      }
    }
    void loadEvent();
    return () => controller.abort();
  }, [attempt, closedPage, pathname]);

  if (closedPage) return <StatusPage message="Accesul invitaților s-a încheiat. Mulțumim pentru amintiri!" />;
  if (state.kind === 'closed') return <Navigate to="/closed" replace />;
  if (state.kind === 'invitation') return <StatusPage message="Deschide linkul din invitație sau scanează codul QR." />;
  if (state.kind === 'error') {
    return (
      <StatusPage message="Pagina nu s-a putut încărca.">
        <button type="button" className="button" onClick={() => {
          setState({ kind: 'loading' });
          setAttempt((previous) => previous + 1);
        }}>Încearcă din nou</button>
      </StatusPage>
    );
  }
  if (state.kind !== 'open') return <StatusPage message="Se încarcă…" />;

  return (
    <Routes>
      <Route index element={<HomePage event={state.event} />} />
      <Route path="/upload" element={state.event.uploadsEnabled
        ? <UploadPage limits={state.event.uploadLimits} />
        : <Destination title="Încarcă fotografii și videoclipuri" message="Încărcările sunt momentan oprite." />} />
      <Route path="/gallery" element={<GalleryPage />} />
      <Route path="/message" element={<GuestbookPage />} />
      <Route path="/success" element={<SuccessPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function StatusPage({ message, children }: PropsWithChildren<{ message: string }>) {
  return (
    <section className="status-panel">
      <h1>Amintiri de la nuntă</h1>
      <p role="status">{message}</p>
      {children}
    </section>
  );
}

function Destination({ title, message }: { title: string; message: string }) {
  return (
    <section className="status-panel">
      <h1>{title}</h1>
      <p>{message}</p>
      <Link to="/" className="button">Înapoi la pagina principală</Link>
    </section>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <GuestLayout>
        <Routes>
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<GuestPage />} />
        </Routes>
      </GuestLayout>
    </BrowserRouter>
  </StrictMode>,
);
