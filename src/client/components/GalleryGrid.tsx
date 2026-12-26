import { Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { GalleryItem } from '../../shared/gallery.ts';

export function GalleryGrid({ items, onSelect, className = 'gallery-grid' }: {
  items: GalleryItem[];
  onSelect: (id: string) => void;
  className?: string;
}) {
  return (
    <ul className={className}>
      {items.map((item, index) => (
        <li key={item.id}>
          <button type="button" className="gallery-tile" onClick={() => onSelect(item.id)}
            aria-label={item.kind === 'video' ? `Redă videoclipul ${index + 1}` : `Deschide fotografia ${index + 1}`}>
            <img src={item.thumbnailUrl} alt="" loading="lazy" decoding="async" />
            {item.kind === 'video' && <span className="gallery-play"><Play size={22} aria-hidden="true" /></span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MediaViewer({ item, onClose }: { item: GalleryItem; onClose: () => void }) {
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
