import { resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type { Request, RequestHandler, Response, NextFunction } from 'express';
import { z } from 'zod';
import type { GalleryPageData } from '../../shared/gallery.ts';
import type { MediaKind } from '../../shared/media.ts';
import type { AppConfig } from '../services/event.ts';

const pageSize = 24;
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);
const visible = "processing_status = 'ready' AND hidden = 0 AND preview_path IS NOT NULL AND thumbnail_path IS NOT NULL";
type ListRow = { id: string; kind: MediaKind; created_at: string };
type PreviewRow = { kind: MediaKind; preview_path: string; thumbnail_path: string };

export function createGalleryRoutes(database: DatabaseSync, config: AppConfig, requireGuest: RequestHandler) {
  const router = Router();
  const firstPage = database.prepare(`
    SELECT id, kind, created_at FROM media WHERE ${visible}
    ORDER BY created_at DESC, id DESC LIMIT ?
  `);
  const laterPage = database.prepare(`
    SELECT id, kind, created_at FROM media WHERE ${visible} AND (created_at, id) < (?, ?)
    ORDER BY created_at DESC, id DESC LIMIT ?
  `);
  const requireGallery: RequestHandler = (_request, response, next) => {
    if (!response.locals.galleryEnabled) {
      response.status(403).json({ error: 'gallery_paused' });
      return;
    }
    next();
  };

  router.get('/api/gallery', requireGuest, requireGallery, (request, response) => {
    const raw = request.query.cursor;
    let rows: ListRow[];
    if (raw === undefined) {
      rows = firstPage.all(pageSize + 1) as ListRow[];
    } else {
      let cursor: z.infer<typeof cursorSchema>;
      try {
        if (typeof raw !== 'string' || raw.length > 200 || !/^[\w-]+$/.test(raw)) throw new Error();
        cursor = cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
      } catch {
        response.status(400).json({ error: 'invalid_cursor' });
        return;
      }
      rows = laterPage.all(...cursor, pageSize + 1) as ListRow[];
    }

    const page = rows.slice(0, pageSize);
    const last = page.at(-1);
    const payload: GalleryPageData = {
      items: page.map(({ id, kind }) => ({
        id, kind,
        thumbnailUrl: `/api/media/${id}/thumbnail`,
        previewUrl: `/api/media/${id}/preview`,
      })),
      nextCursor: rows.length > pageSize && last
        ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString('base64url')
        : null,
    };
    response.json(payload);
  });

  router.get('/api/media/:id/:variant', requireGuest, requireGallery,
    servePreview(database, config));

  return router;
}

export function servePreview(database: DatabaseSync, config: AppConfig, admin = false) {
  const directory = resolve(config.DATA_DIRECTORY, 'previews');
  const visiblePreview = database.prepare(`
    SELECT kind, preview_path, thumbnail_path FROM media WHERE id = ? AND ${admin ? "processing_status='ready'" : visible}
  `);

  return (request: Request<{ id: string; variant: string }>, response: Response, next: NextFunction) => {
    const { id, variant } = request.params;
    if (!z.uuid().safeParse(id).success || (variant !== 'preview' && variant !== 'thumbnail')) {
      response.status(404).end();
      return;
    }
    const media = visiblePreview.get(id) as PreviewRow | undefined;
    const thumbnail = variant === 'thumbnail';
    const video = !thumbnail && media?.kind === 'video';
    const filename = thumbnail ? `${id}-thumb.webp` : `${id}.${video ? 'mp4' : 'webp'}`;
    if (!media || filename !== (thumbnail ? media.thumbnail_path : media.preview_path)) {
      response.status(404).end();
      return;
    }
    response.set('X-Content-Type-Options', 'nosniff');
    response.sendFile(filename, { root: directory, cacheControl: false, lastModified: false }, (error) => {
      if (!error) return;
      if (response.headersSent) next(error);
      else if ('status' in error && error.status === 404) response.status(404).end();
      else next(error);
    });
  };
}
