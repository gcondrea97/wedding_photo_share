import * as capacity from '../../src/server/services/capacity.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, test, vi } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';

const sample = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=', 'base64');
const tus = { 'Tus-Resumable': '1.0.0' };

test.each(['local', 'google'])('resumes tus transfers and registers each verified original once (%s)', async (provider) => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-uploads-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({
      NODE_ENV: 'test', EVENT_TOKEN: 'test-invitation', DATA_DIRECTORY: directory, STORAGE_PROVIDER: provider,
      ADMIN_EMAILS: 'owner@example.com', GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test',
      GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback',
      TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    });
    if (provider === 'google') vi.spyOn(capacity, 'driveSpace').mockResolvedValue(1_000_000_000);
    const app = createApp({ database, config });
    const guest = request.agent(app);
    const otherGuest = request.agent(app);
    await guest.get('/w/test-invitation').expect(302);
    await otherGuest.get('/w/test-invitation').expect(302);
    const files = [1, 2, 3].map((number) => ({
      id: randomUUID(), name: `photo-${number}.png`, type: 'image/png', size: sample.length,
    }));
    const submission = { id: randomUUID(), files, message: 'Casă de piatră!' };
    await guest.post('/api/submissions').send(submission).expect(201);
    await guest.post('/api/submissions').send(submission).expect(200);
    await otherGuest.post('/api/submissions').send(submission).expect(409);
    await otherGuest.get(`/api/submissions/${submission.id}/status`).expect(404);
    const create = (id: string, size = sample.length) => guest.post('/api/uploads').set(tus)
      .set('X-Upload-Id', id).set('Upload-Length', String(size));
    const patch = (path: string, offset: number, bytes: Buffer) => guest.patch(path).set(tus)
      .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', String(offset)).send(bytes);

    const first = `/api/uploads/${files[0].id}`;
    await create(files[0].id, sample.length + 1).expect(400);
    await create(files[0].id).expect(201).expect('Location', first);
    await otherGuest.head(first).set(tus).expect(404);
    await patch(first, 0, sample.subarray(0, 20)).expect(204).expect('Upload-Offset', '20');
    await create(files[0].id).expect(201);
    await guest.head(first).set(tus).expect(200).expect('Upload-Offset', '20');
    await patch(first, 20, sample.subarray(20)).expect(204).expect('Upload-Offset', String(sample.length));
    await guest.get(first).expect(404);
    await guest.head(first).set(tus).expect(200).expect('Upload-Offset', String(sample.length));
    await patch(first, 0, sample).expect(409);

    const second = `/api/uploads/${files[1].id}`;
    await create(files[1].id).expect(201);
    await patch(second, 0, sample).expect(204);

    const third = `/api/uploads/${files[2].id}`;
    await create(files[2].id).expect(201);
    await patch(third, 0, Buffer.alloc(sample.length)).expect(422);
    await guest.get(`/api/submissions/${submission.id}/status`).expect(200).expect({
      files: files.map(({ id }, index) => ({ id, status: index === 2 ? 'rejected' : 'received' })),
    });
    expect(database.prepare('SELECT count(*) AS total FROM submissions').get()?.total).toBe(1);
    expect(database.prepare(`
      SELECT DISTINCT submissions.message FROM media JOIN submissions ON submissions.id = media.submission_id
    `).all()).toEqual([{ message: 'Casă de piatră!' }]);
    expect(database.prepare('SELECT count(*) AS total FROM media').get()?.total).toBe(2);
    expect(database.prepare("SELECT count(*) AS total FROM jobs WHERE kind = 'preview'").get()?.total).toBe(2);
    expect(database.prepare("SELECT count(*) AS total FROM jobs WHERE kind = 'archive'").get()?.total)
      .toBe(provider === 'google' ? 2 : 0);
    expect(readFileSync(join(directory, 'uploads', files[0].id))).toEqual(sample);
  } finally {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('video size is enforced in bytes and an unsupported file rejects the entire batch', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-limits-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({ NODE_ENV: 'test', EVENT_TOKEN: 'invite', DATA_DIRECTORY: directory, MAX_VIDEO_MB: '1' });
    const guest = request.agent(createApp({ database, config }));
    await guest.get('/w/invite').expect(302);
    const clip = { id: randomUUID(), name: 'dance.mov', type: 'video/quicktime', size: 1_000_000 };
    const submission = { id: randomUUID(), files: [clip] };
    await guest.post('/api/submissions').send({ ...submission, files: [{ ...clip, size: clip.size + 1 }] }).expect(422);
    const unsupported = { id: randomUUID(), name: 'note.txt', type: 'text/plain', size: 20 };
    await guest.post('/api/submissions').send({ ...submission, files: [clip, unsupported] }).expect(422);
    for (const table of ['submissions', 'upload_sessions', 'jobs']) {
      expect(database.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total).toBe(0);
    }
    await guest.post('/api/submissions').send(submission).expect(201);
    expect(database.prepare('SELECT expected_size_bytes FROM upload_sessions').get()?.expected_size_bytes).toBe(clip.size);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
