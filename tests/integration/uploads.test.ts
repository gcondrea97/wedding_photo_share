import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';

const sample = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=', 'base64');
const tus = { 'Tus-Resumable': '1.0.0' };

test('resumes interrupted tus transfers and registers each verified original once', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-uploads-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({ NODE_ENV: 'test', EVENT_TOKEN: 'test-invitation', DATA_DIRECTORY: directory });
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
    expect(readFileSync(join(directory, 'uploads', files[0].id))).toEqual(sample);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
