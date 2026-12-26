import { ArrowLeft, ChevronLeft, ChevronRight, Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { GalleryItem, GalleryPageData } from '../../shared/gallery.ts';

type GalleryState =
  | { kind: 'loading' }
  | { kind: 'open'; data: GalleryPageData }
  | { kind: 'error'; message: string; retry: boolean };

export function GalleryPage() {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [state, setState] = useState<GalleryState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const cursor = cursors.at(-1) ?? null;

  useEffect(() => {
    const controller = new AbortController();
    const url = cursor ? `/api/gallery?cursor=${encodeURIComponent(cursor)}` : '/api/gallery';
    let inFlight = false;
    async function refresh() {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (response.status === 401 || response.status === 403 || response.status === 410) {
          const message = {
            401: 'Deschide din nou linkul invitației pentru a vedea galeria.',
            403: 'Galeria este momentan indisponibilă.',
            410: 'Accesul invitaților s-a încheiat.',
          }[response.status];
          if (!controller.signal.aborted) {
            setState({ kind: 'error', message, retry: response.status === 403 });
            setSelectedId(undefined);
          }
          return;
        }
        if (!response.ok) throw new Error();
        const data: GalleryPageData = await response.json();
        if (!controller.signal.aborted) setState({ kind: 'open', data });
      } catch {
        if (!controller.signal.aborted) {
          setState((current) => current.kind === 'open' ? current : {
            kind: 'error', message: 'Galeria nu s-a putut încărca.', retry: true,
          });
        }
      } finally {
        inFlight = false;
      }
    }

    void refresh();
    function refreshVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    const timer = cursor === null ? setInterval(refreshVisible, 15_000) : undefined;
    if (cursor === null) document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [cursor, attempt]);

  const selected = state.kind === 'open' ? state.data.items.find(({ id }) => id === selectedId) : undefined;

  function changePage(next: (string | null)[]) {
    setSelectedId(undefined);
    setState({ kind: 'loading' });
    setCursors(next);
  }

  return (
    <section className="gallery-page" aria-labelledby="gallery-heading">
      <Link to="/" className="back-link"><ArrowLeft size={18} aria-hidden="true" /> Înapoi</Link>
      <h1 id="gallery-heading">Galerie</h1>
      {state.kind === 'loading' && <p className="gallery-notice" role="status">Se încarcă galeria…</p>}
      {state.kind === 'error' && (
        <div className="gallery-notice">
          <p role="status">{state.message}</p>
          {state.retry && <button type="button" className="button" onClick={() => {
            setState({ kind: 'loading' });
            setAttempt((value) => value + 1);
          }}>Încearcă din nou</button>}
        </div>
      )}
      {state.kind === 'open' && (
        <>
          {state.data.items.length === 0 && <p className="gallery-notice">Încă nu sunt fotografii sau videoclipuri în galerie.</p>}
          <ul className="gallery-grid">
            {state.data.items.map((item, index) => (
              <li key={item.id}>
                <button type="button" className="gallery-tile" onClick={() => setSelectedId(item.id)}
                  aria-label={item.kind === 'video' ? `Redă videoclipul ${index + 1}` : `Deschide fotografia ${index + 1}`}>
                  <img src={item.thumbnailUrl} alt="" loading="lazy" decoding="async" />
                  {item.kind === 'video' && <span className="gallery-play"><Play size={22} aria-hidden="true" /></span>}
                </button>
              </li>
            ))}
          </ul>
          {(cursors.length > 1 || state.data.nextCursor) && (
            <nav className="gallery-pagination" aria-label="Paginarea galeriei">
              {cursors.length > 1 && <button type="button" className="button" onClick={() => changePage(cursors.slice(0, -1))}>
                <ChevronLeft size={17} aria-hidden="true" /> Înapoi
              </button>}
              {state.data.nextCursor && <button type="button" className="button" onClick={() => changePage([...cursors, state.data.nextCursor])}>
                Mai multe <ChevronRight size={17} aria-hidden="true" />
              </button>}
            </nav>
          )}
        </>
      )}
      {selected && <MediaViewer key={selected.id} item={selected} onClose={() => setSelectedId(undefined)} />}
    </section>
  );
}

function MediaViewer({ item, onClose }: { item: GalleryItem; onClose: () => void }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const dialog = viewer.current;
    const previouslyFocused = document.activeElement;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);

  return (
    <dialog ref={viewer} className="media-viewer" aria-label={item.kind === 'video' ? 'Videoclip din galerie' : 'Fotografie din galerie'}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}>
      <button type="button" className="viewer-close" aria-label="Închide previzualizarea" onClick={onClose}>
        <X aria-hidden="true" size={24} />
      </button>
      {unavailable ? <p role="status">Previzualizarea nu mai este disponibilă.</p> : item.kind === 'video'
        ? <video src={item.previewUrl} poster={item.thumbnailUrl} controls controlsList="nodownload"
            playsInline autoPlay onError={() => setUnavailable(true)} />
        : <img src={item.previewUrl} alt="Fotografie din galerie" onError={() => setUnavailable(true)} />}
    </dialog>
  );
}
