import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { GalleryGrid, MediaViewer } from '../components/GalleryGrid.tsx';
import { useGallery } from '../services/useGallery.ts';

export function GalleryPage() {
  const { state, selected, setSelectedId, cursors, changePage, retry } = useGallery();
  return (
    <section className="gallery-page" aria-labelledby="gallery-heading">
      <Link to="/" className="back-link"><ArrowLeft size={18} aria-hidden="true" /> Înapoi</Link>
      <h1 id="gallery-heading">Galerie</h1>
      {state.kind === 'loading' && <p className="gallery-notice" role="status">Se încarcă galeria…</p>}
      {state.kind === 'error' && (
        <div className="gallery-notice">
          <p role="status">{state.message}</p>
          {state.retry && <button type="button" className="button" onClick={retry}>Încearcă din nou</button>}
        </div>
      )}
      {state.kind === 'open' && (
        <>
          {state.data.items.length === 0 && <p className="gallery-notice">Încă nu sunt fotografii sau videoclipuri în galerie.</p>}
          <GalleryGrid items={state.data.items} onSelect={setSelectedId} />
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
