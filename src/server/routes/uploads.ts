import { queueSheet } from '../workers/sheet-worker.ts';
import { queueArchive } from '../workers/archive-worker.ts';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ERRORS, Server } from '@tus/server';
import { Router, json } from 'express';
import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { detectMediaKind } from '../../shared/media.ts';
import { guestMessageLimit, guestNameLimit } from '../../shared/submission.ts';
import { createLocalStorage } from '../storage/local.ts';
import type { AppConfig } from '../services/event.ts';

const uploadPath = '/api/uploads';
const uploadLifetime = 86_400_000;
const submissionSchema = z.object({
  id: z.uuid(),
  guestName: z.string().trim().max(guestNameLimit).default(''),
  message: z.string().trim().max(guestMessageLimit).default(''),
  files: z.array(z.object({
    id: z.uuid(),
    name: z.string().min(1).max(255),
    type: z.string().max(100).default(''),
    size: z.number().int().positive(),
  })).max(100),
}).refine(({ files, message }) => {
  if (files.length === 0) return message.length > 0;
  return new Set(files.map(({ id }) => id)).size === files.length;
});

type UploadSlot = {
  id: string;
  submission_id: string;
  guest_session_id: string;
  expected_size_bytes: number;
  expires_at: string;
  original_name: string;
  kind: 'photo' | 'video';
  status: 'pending' | 'received' | 'rejected';
};

export function createUploadRoutes(
  database: DatabaseSync,
  config: AppConfig,
  requireGuest: RequestHandler,
  clock: () => Date,
) {
  const router = Router();
  const storage = createLocalStorage(config.DATA_DIRECTORY);
  const slotById = database.prepare('SELECT * FROM upload_sessions WHERE id = ?');
  const getSlot = (id: string) => slotById.get(id) as UploadSlot | undefined;
  const activeTransfers = new Map<string, number>();
  const finalizations = new Map<string, Promise<string>>();
  const sizeLimits = { photo: config.MAX_PHOTO_MB * 1_000_000, video: config.MAX_VIDEO_MB * 1_000_000 };

  function finish(slot: UploadSlot) {
    const existing = finalizations.get(slot.id);
    if (existing) return existing;
    const completion = (async () => {
      const current = getSlot(slot.id);
      if (current?.status !== 'pending') return current?.status ?? 'rejected';
      const format = await storage.readFormat(slot.id);
      if (!format || detectMediaKind(format) !== slot.kind) {
        database.prepare("UPDATE upload_sessions SET status = 'rejected' WHERE id = ?").run(slot.id);
        await storage.uploads.remove(slot.id);
        return 'rejected';
      }
      // Use the slot ID as the media ID so recovery cannot register two copies.
      database.exec('BEGIN');
      try {
        database.prepare(`
          INSERT INTO media (id, submission_id, original_name, kind, size_bytes, created_at)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
        `).run(slot.id, slot.submission_id, slot.original_name, slot.kind, slot.expected_size_bytes, clock().toISOString());
        database.prepare(`
          INSERT INTO jobs (id, kind, media_id, next_attempt_at) VALUES (?, 'preview', ?, ?)
          ON CONFLICT DO NOTHING
        `).run(slot.id, slot.id, clock().toISOString());
        if (config.STORAGE_PROVIDER === 'google') queueArchive(database, slot.id);
        database.prepare("UPDATE upload_sessions SET status = 'received' WHERE id = ?").run(slot.id);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
      return 'received';
    })().finally(() => finalizations.delete(slot.id));
    finalizations.set(slot.id, completion);
    return completion;
  }

  const server = new Server({
    path: uploadPath,
    datastore: storage.uploads,
    relativeLocation: true,
    namingFunction: (request) => request.headers.get('x-upload-id')!,
    onResponseError: (_request, error) =>
      'status_code' in error && error.status_code < 500 ? undefined : {
        status_code: 500, body: 'Upload could not be saved.',
      },
    onUploadFinish: async (_request, upload) => {
      const slot = getSlot(upload.id);
      if (!slot || await finish(slot) !== 'received') {
        return { status_code: 422, body: 'Unsupported file content.' };
      }
    },
  });

  const requireUploads: RequestHandler = (_request, response, next) => {
    if (!response.locals.uploadsEnabled) {
      response.status(403).json({ error: 'uploads_paused' });
      return;
    }
    next();
  };

  router.post('/api/submissions', requireGuest, json({ limit: '128kb' }), (request, response) => {
    const parsed = submissionSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: 'invalid_submission' });
      return;
    }
    const input = parsed.data;
    if (input.files.length > 0 && !response.locals.uploadsEnabled) {
      response.status(403).json({ error: 'uploads_paused' });
      return;
    }
    const owner = String(response.locals.guestSessionId);
    const signature = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const previous = database.prepare('SELECT guest_session_id, request_hash FROM submissions WHERE id = ?').get(input.id);
    if (previous) {
      if (previous.guest_session_id !== owner || previous.request_hash !== signature) {
        response.status(409).json({ error: 'submission_conflict' });
        return;
      }
      response.json({ id: input.id });
      return;
    }
    const files = input.files.map((file) => ({ ...file, kind: detectMediaKind(file.type, file.name) }));
    if (files.some((file) => !file.kind || file.size > sizeLimits[file.kind])) {
      response.status(422).json({ error: 'invalid_file' });
      return;
    }
    if (files.some(({ id }) => getSlot(id))) {
      response.status(409).json({ error: 'submission_conflict' });
      return;
    }
    const now = clock();
    database.exec('BEGIN');
    try {
      database.prepare(`
        INSERT INTO submissions (id, guest_name, message, created_at, guest_session_id, request_hash)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(input.id, input.guestName || null, input.message || null, now.toISOString(), owner, signature);
      if (config.STORAGE_PROVIDER === 'google') queueSheet(database, input.id);
      const insert = database.prepare(`
        INSERT INTO upload_sessions
          (id, submission_id, guest_session_id, expected_size_bytes, expires_at, original_name, kind)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const expiresAt = new Date(now.getTime() + uploadLifetime).toISOString();
      for (const file of files) insert.run(file.id, input.id, owner, file.size, expiresAt, file.name, file.kind!);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(201).json({ id: input.id });
  });

  router.get('/api/submissions/:id/status', requireGuest, async (request: Request<{ id: string }>, response) => {
    const submission = database.prepare('SELECT 1 FROM submissions WHERE id = ? AND guest_session_id = ?')
      .get(request.params.id, response.locals.guestSessionId);
    if (!submission) {
      response.status(404).json({ error: 'not_found' });
      return;
    }
    const slots = database.prepare('SELECT * FROM upload_sessions WHERE submission_id = ?')
      .all(request.params.id) as UploadSlot[];
    const files = await Promise.all(slots.map(async (slot) => {
      let status: string = slot.status;
      if (status === 'pending') {
        // Recover a fully written upload if the server stopped before registering it.
        const upload = await storage.uploads.getUpload(slot.id).catch((error: unknown) => {
          if (error === ERRORS.FILE_NOT_FOUND || error === ERRORS.FILE_NO_LONGER_EXISTS) return undefined;
          throw error;
        });
        if (upload?.offset === slot.expected_size_bytes) status = await finish(slot);
        else if (slot.expires_at <= clock().toISOString()) status = 'expired';
      }
      return { id: slot.id, status };
    }));
    response.json({ files });
  });

  const handleUpload: RequestHandler = async (request: Request<{ id?: string }>, response) => {
    response.set('Tus-Resumable', '1.0.0');
    const creation = request.method === 'POST';
    const id = creation ? request.get('x-upload-id') : request.params.id;
    const slot = id ? getSlot(id) : undefined;
    if (!slot || slot.guest_session_id !== response.locals.guestSessionId) {
      response.status(404).end();
      return;
    }
    if (slot.status === 'rejected' || (slot.status === 'pending' && slot.expires_at <= clock().toISOString())) {
      response.status(410).end();
      return;
    }
    if (creation && (request.get('upload-length') !== String(slot.expected_size_bytes) ||
      request.get('upload-defer-length') || request.get('content-type') || request.get('transfer-encoding') ||
      Number(request.get('content-length') ?? 0) !== 0)) {
      response.status(400).end();
      return;
    }
    // A retry after cleanup must never recreate or overwrite a completed original.
    if (slot.status === 'received') {
      const size = String(slot.expected_size_bytes);
      response.set({ 'Upload-Offset': size, 'Upload-Length': size, 'Cache-Control': 'no-store' });
      if (creation) response.set('Location', uploadPath + '/' + slot.id);
      response.status(creation ? 201 : request.method === 'HEAD' ? 200 : 409).end();
      return;
    }
    if (request.method !== 'PATCH') {
      await server.handle(request, response);
      return;
    }
    const owner = slot.guest_session_id;
    const active = activeTransfers.get(owner) ?? 0;
    if (active >= 2) {
      response.set('Retry-After', '1').status(429).end();
      return;
    }
    activeTransfers.set(owner, active + 1);
    try {
      await server.handle(request, response);
    } finally {
      const remaining = (activeTransfers.get(owner) ?? 1) - 1;
      if (remaining === 0) activeTransfers.delete(owner);
      else activeTransfers.set(owner, remaining);
    }
  };

  router.post(uploadPath, requireGuest, requireUploads, handleUpload);
  router.head(uploadPath + '/:id', requireGuest, requireUploads, handleUpload);
  router.patch(uploadPath + '/:id', requireGuest, requireUploads, handleUpload);
  return router;
}
