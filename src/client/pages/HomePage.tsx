import { ArrowDown, Heart, LayoutGrid, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { GalleryGrid, MediaViewer } from '../components/GalleryGrid.tsx';
import { useGallery } from '../services/useGallery.ts';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import '@fontsource-variable/dm-sans';
import './home.css';

export type GuestEvent = {
  coupleNames: string | null;
  weddingDate: string | null;
  welcomeMessage: string | null;
  uploadsEnabled: boolean;
  galleryEnabled: boolean;
  uploadLimits: { photoBytes: number; videoBytes: number; videoSeconds: number };
};

function formatWeddingDate(date: string) {
  return new Intl.DateTimeFormat('ro-RO', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(date));
}

export function HomePage({ event }: { event: GuestEvent }) {
  const { state, selected, setSelectedId } = useGallery(event.galleryEnabled);
  const items = state.kind === 'open' ? state.data.items.slice(0, 12) : [];
  const names = event.coupleNames?.split(/\s*(?:&| și )\s*/i);
  const pair = names?.length === 2 && names.every(Boolean) ? names : null;

  return (
    <div className="album-home">
      <nav className="album-nav" aria-label="Albumul nunții">
        <span className="monogram" aria-hidden="true">
          {pair ? <>{pair[0][0]}<em>&amp;</em>{pair[1][0]}</> : <Heart />}
        </span>
        {event.galleryEnabled && <Link to="/gallery"><LayoutGrid size={19} />Galerie</Link>}
        <Link to="/message"><Heart size={20} />Lasă un mesaj</Link>
      </nav>
      <section className={items.length >= 4 ? 'album-stage spread' : 'album-stage'} aria-labelledby="guest-heading">
        <div className="invitation">
          <div className="portrait">
            <img src="/wedding-garden.webp" alt="" width="1200" height="800" />
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M10 22C7 17 1 7 5 5C8 3 11 8 12 12C14 6 22 0 22 6C22 12 14 18 8 23" />
            </svg>
          </div>
          {event.weddingDate && <time dateTime={event.weddingDate}>{formatWeddingDate(event.weddingDate)}</time>}
          <h1 id="guest-heading">{pair
            ? <>{pair[0]} <span><em>&amp;</em> {pair[1]}</span></>
            : event.coupleNames || 'Amintiri de la nuntă'}</h1>
          <p>{event.welcomeMessage || 'Cum s-a văzut nunta prin ochii tăi?'}</p>
          {event.uploadsEnabled
            ? <Link to="/upload" className="album-upload"><Plus aria-hidden="true" />Adaugă poze și clipuri</Link>
            : <p className="availability-note">Încărcările sunt momentan oprite.</p>}
        </div>
        {!event.galleryEnabled && <p className="availability-note">Galeria este momentan indisponibilă.</p>}
        {state.kind === 'error' && <p className="availability-note" role="status">{state.message}</p>}
        {items.length > 0 && <>
          <Link className="album-caption" to="/gallery">
            <span>Din album</span><strong>În direct</strong><ArrowDown size={20} />
          </Link>
          <GalleryGrid className="prints" items={items} onSelect={setSelectedId} />
        </>}
        {selected && <MediaViewer key={selected.id} item={selected} onClose={() => setSelectedId(undefined)} />}
      </section>
    </div>
  );
}
