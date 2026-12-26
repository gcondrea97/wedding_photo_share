import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import type { GalleryPageData } from '../../src/shared/gallery.ts';

test('gallery paginates visible previews and checks permissions on every media request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-gallery-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({
      NODE_ENV: 'test', EVENT_TOKEN: 'test-invitation', WEDDING_DATE: '2027-06-05', DATA_DIRECTORY: directory,
    });
    let now = new Date('2027-06-06T12:00:00Z');
    const app = createApp({ database, config, clock: () => now });
    const guest = request.agent(app);
    const submission = randomUUID();
    const timestamp = now.toISOString();
    database.prepare('INSERT INTO submissions (id, guest_name, message, created_at) VALUES (?, ?, ?, ?)')
      .run(submission, 'Private name', 'Private message', timestamp);
    const insert = database.prepare(`
      INSERT INTO media (id, submission_id, kind, size_bytes, original_name,
        processing_status, hidden, preview_path, thumbnail_path, created_at)
      VALUES (?, ?, ?, 128, 'private-name.jpg', ?, ?, ?, ?, ?)
    `);
    const publicIds = Array.from({ length: 26 }, () => randomUUID()).sort().reverse();
    for (const id of publicIds) {
      insert.run(id, submission, 'video', 'ready', 0, `${id}.mp4`, `${id}-thumb.webp`, timestamp);
    }
    const hiddenIds = [
      { id: randomUUID(), status: 'ready', hidden: 1 },
      { id: randomUUID(), status: 'pending', hidden: 0 },
      { id: randomUUID(), status: 'rejected', hidden: 0 },
    ];
    for (const { id, status, hidden } of hiddenIds) {
      insert.run(id, submission, 'photo', status, hidden, `${id}.webp`, `${id}-thumb.webp`, timestamp);
    }

    const mediaId = publicIds[0];
    const preview = `/api/media/${mediaId}/preview`;
    const thumb = `/api/media/${mediaId}/thumbnail`;
    writeFileSync(join(directory, 'previews', `${mediaId}.mp4`), Buffer.alloc(128));
    writeFileSync(join(directory, 'previews', `${mediaId}-thumb.webp`), Buffer.alloc(8));

    await request(app).get('/api/gallery').expect(401);
    await request(app).get(preview).expect(401);
    await guest.get('/w/test-invitation').expect(302);
    await guest.get('/api/gallery?cursor=bad').expect(400);

    const first = (await guest.get('/api/gallery').expect(200)).body as GalleryPageData;
    expect(first.items.map(({ id }) => id)).toEqual(publicIds.slice(0, 24));
    expect(first.items[0]).toEqual({ id: mediaId, kind: 'video', thumbnailUrl: thumb, previewUrl: preview });
    expect(first.nextCursor).toBeTruthy();
    const second = (await guest.get('/api/gallery').query({ cursor: first.nextCursor }).expect(200)).body as GalleryPageData;
    expect(second.items.map(({ id }) => id)).toEqual(publicIds.slice(24));
    expect(second.nextCursor).toBeNull();

    await guest.get(thumb).expect(200).expect('Content-Type', 'image/webp');
    await guest.get(preview).set('Range', 'bytes=0-31').expect(206)
      .expect('Content-Range', 'bytes 0-31/128').expect('Cache-Control', 'no-store');
    for (const { id } of hiddenIds) await guest.get(`/api/media/${id}/preview`).expect(404);
    await guest.get(`/api/media/${mediaId}/original`).expect(404);
    database.prepare('UPDATE media SET hidden = 1 WHERE id = ?').run(mediaId);
    await guest.get(preview).expect(404);
    await guest.get(thumb).expect(404);
    database.exec('UPDATE settings SET gallery_enabled = 0 WHERE id = 1');
    await guest.get('/api/gallery').expect(403);
    await guest.get(preview).expect(403);
    now = new Date('2027-07-05T12:00:00Z');
    await guest.get('/api/gallery').expect(410);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
