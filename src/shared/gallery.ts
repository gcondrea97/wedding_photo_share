import type { MediaKind } from './media.ts';

export type GalleryItem = {
  id: string;
  kind: MediaKind;
  thumbnailUrl: string;
  previewUrl: string;
};

export type GalleryPageData = {
  items: GalleryItem[];
  nextCursor: string | null;
};
