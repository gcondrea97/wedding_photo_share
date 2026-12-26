import { useEffect, useState } from 'react';
import type { GalleryPageData } from '../../shared/gallery.ts';

type GalleryState =
  | { kind: 'loading' }
  | { kind: 'open'; data: GalleryPageData }
  | { kind: 'error'; message: string; retry: boolean };

export function useGallery(enabled = true) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [state, setState] = useState<GalleryState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const cursor = cursors.at(-1) ?? null;

  useEffect(() => {
    if (!enabled) return;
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
  }, [cursor, attempt, enabled]);

  const selected = state.kind === 'open' ? state.data.items.find(({ id }) => id === selectedId) : undefined;

  function changePage(next: (string | null)[]) {
    setSelectedId(undefined);
    setState({ kind: 'loading' });
    setCursors(next);
  }

  function retry() {
    setState({ kind: 'loading' });
    setAttempt(value => value + 1);
  }

  return { state, selected, setSelectedId, cursors, changePage, retry };
}
