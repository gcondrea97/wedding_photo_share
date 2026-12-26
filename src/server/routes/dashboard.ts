import type { DatabaseSync } from 'node:sqlite';
import { Router, json } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { readEvent, type AppConfig } from '../services/event.ts';
import { driveClient } from '../storage/drive.ts';
import { readToken } from '../storage/credentials.ts';
import { servePreview } from './gallery.ts';

const settings = z.strictObject({ uploadsEnabled: z.boolean().optional(), galleryEnabled: z.boolean().optional() })
  .refine(value => Object.keys(value).length > 0);
const hidden = z.strictObject({ hidden: z.boolean() });
const pagination = z.object({ page: z.coerce.number().int().min(1).max(1_000_000).default(1) });
const size = 24;

export function dashboardRoutes(db: DatabaseSync, config: AppConfig, clock: () => Date) {
  const router = Router();
  router.get('/stats', (_request, response) => {
    const event = readEvent(db, config, clock());
    const flags = db.prepare('SELECT uploads_enabled, gallery_enabled FROM settings WHERE id=1').get()!;
    const totals = db.prepare(`SELECT count(*) FILTER(WHERE kind='photo') photos,
      count(*) FILTER(WHERE kind='video') videos,
      (SELECT count(*) FROM submissions WHERE message IS NOT NULL) messages FROM media`).get();
    const jobs = db.prepare(`SELECT kind, count(*) FILTER(WHERE status IN ('pending','running')) pending,
      count(*) FILTER(WHERE status='failed') failed,
      count(*) FILTER(WHERE status='pending' AND attempts>0) retrying
      FROM jobs WHERE status!='completed' GROUP BY kind`).all();
    response.json({ ...totals, jobs, closed: event.closed, coupleNames: event.coupleNames, weddingDate: event.weddingDate,
      uploadsEnabled: Boolean(flags.uploads_enabled), galleryEnabled: Boolean(flags.gallery_enabled),
      hasInvitation: Boolean(config.EVENT_TOKEN), production: config.NODE_ENV === 'production' });
  });

  router.get('/storage', async (_request, response) => {
    if (config.STORAGE_PROVIDER === 'local') return response.json({ status: 'local' });
    const row = db.prepare('SELECT encrypted_refresh_token FROM google_credentials WHERE id=1').get();
    if (!row) return response.json({ status: 'unconnected' });
    try {
      const client = driveClient(config, readToken(config, row.encrypted_refresh_token as Uint8Array));
      const { data } = await client.about.get({ fields: 'storageQuota' }, { timeout: 10000 });
      const { limit, usage } = data.storageQuota ?? {};
      response.json({ status: 'connected', remaining: limit && usage ? Math.max(0, Number(limit) - Number(usage)) : null });
    } catch {
      response.status(503).json({ error: 'quota_unavailable' });
    }
  });

  router.patch('/settings', json({ limit: '1kb' }), (request, response) => {
    const input = settings.safeParse(request.body);
    if (!input.success) return response.sendStatus(400);
    const { uploadsEnabled, galleryEnabled } = input.data;
    db.prepare(`UPDATE settings SET uploads_enabled=coalesce(?,uploads_enabled),
      gallery_enabled=coalesce(?,gallery_enabled) WHERE id=1`).run(
      uploadsEnabled === undefined ? null : Number(uploadsEnabled),
      galleryEnabled === undefined ? null : Number(galleryEnabled));
    response.sendStatus(204);
  });

  for (const [path, query] of Object.entries({
    media: `SELECT id, original_name name, kind, processing_status status, hidden, created_at createdAt,
      CASE WHEN archive_status='archived' THEN drive_file_id END driveId FROM media`,
    messages: 'SELECT id, guest_name name, message, created_at createdAt FROM submissions WHERE message IS NOT NULL',
  })) {
    const list = db.prepare(query + ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?');
    router.get('/' + path, (request, response) => {
      const input = pagination.safeParse(request.query);
      if (!input.success) return response.sendStatus(400);
      const rows = list.all(size + 1, (input.data.page - 1) * size);
      response.json({ items: rows.slice(0, size), hasMore: rows.length > size });
    });
  }

  router.get('/media/:id/:variant', servePreview(db, config, true));
  router.patch('/media/:id', json({ limit: '1kb' }), (request, response) => {
    const input = hidden.safeParse(request.body);
    if (!input.success) return response.sendStatus(400);
    const result = db.prepare('UPDATE media SET hidden=? WHERE id=?').run(Number(input.data.hidden), request.params.id);
    response.sendStatus(result.changes ? 204 : 404);
  });

  router.get('/qr', async (request, response) => {
    const format = request.query.format ?? 'png';
    if (format !== 'png' && format !== 'svg') return response.sendStatus(400);
    if (!config.EVENT_TOKEN) return response.sendStatus(409);
    const url = new URL('/w/' + encodeURIComponent(config.EVENT_TOKEN), config.APP_URL).href;
    const options = { margin: 4, errorCorrectionLevel: 'Q' as const, color: { dark: '#152e49', light: '#ffffff' } };
    try {
      const output = format === 'svg' ? await QRCode.toString(url, { ...options, type: 'svg' })
        : await QRCode.toBuffer(url, { ...options, scale: 16 });
      response.type(format === 'svg' ? 'image/svg+xml' : 'image/png').send(output);
    } catch {
      response.status(422).json({ error: 'qr_unavailable' });
    }
  });

  return router;
}
