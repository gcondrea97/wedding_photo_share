import { Camera, Images, PenLine } from 'lucide-react';
import { ActionLink } from '../components/ActionLink.tsx';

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
  return (
    <>
      <section className="hero" aria-labelledby="guest-heading">
        <div className="hero-copy">
          {event.weddingDate && <time dateTime={event.weddingDate}>{formatWeddingDate(event.weddingDate)}</time>}
          <h1 id="guest-heading">{event.coupleNames || 'Amintiri de la nuntă'}</h1>
          <p>{event.welcomeMessage || 'Împărtășește amintirile tale cu noi.'}</p>
        </div>
        <div className="hero-image" aria-hidden="true" />
      </section>
      <nav className="guest-actions" aria-label="Ce vrei să faci?">
        {event.uploadsEnabled && (
          <ActionLink to="/upload" label="Încarcă fotografii și videoclipuri" icon={Camera} primary />
        )}
        {event.galleryEnabled && <ActionLink to="/gallery" label="Vezi galeria" icon={Images} />}
        <ActionLink to="/message" label="Lasă-ne un mesaj" icon={PenLine} />
      </nav>
      {(!event.uploadsEnabled || !event.galleryEnabled) && (
        <p className="availability-note">
          {!event.uploadsEnabled && 'Încărcările sunt momentan oprite. '}
          {!event.galleryEnabled && 'Galeria este momentan indisponibilă.'}
        </p>
      )}
    </>
  );
}
