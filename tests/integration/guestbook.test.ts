import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';

test('stores anonymous standalone notes privately when media uploads are paused', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-guestbook-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({ NODE_ENV: 'test', EVENT_TOKEN: 'test-invitation', DATA_DIRECTORY: directory });
    const app = createApp({ database, config });
    const guest = request.agent(app);
    const otherGuest = request.agent(app);
    const note = { id: randomUUID(), message: '  Casă de piatră!  ', files: [] };

    await request(app).post('/api/submissions').send(note).expect(401);
    await guest.get('/w/test-invitation').expect(302);
    await otherGuest.get('/w/test-invitation').expect(302);
    database.exec('UPDATE settings SET uploads_enabled = 0 WHERE id = 1');

    await guest.post('/api/submissions').send({ ...note, message: '   ' }).expect(400);
    await guest.post('/api/submissions').send({ ...note, guestName: 'a'.repeat(101) }).expect(400);
    await guest.post('/api/submissions').send({ ...note, message: 'a'.repeat(2001) }).expect(400);
    await guest.post('/api/submissions').send({
      ...note, files: [{ id: randomUUID(), name: 'photo.jpg', size: 100 }],
    }).expect(403);

    await guest.post('/api/submissions').send(note).expect(201).expect({ id: note.id });
    await guest.post('/api/submissions').send(note).expect(200).expect({ id: note.id });
    await guest.get(`/api/submissions/${note.id}/status`).expect(200).expect({ files: [] });
    await otherGuest.get(`/api/submissions/${note.id}/status`).expect(404);
    await otherGuest.get('/api/gallery').expect(200).expect({ items: [], nextCursor: null });
    await otherGuest.get('/api/admin/messages').expect(401, { error: 'admin_session_required', configured: false });
    expect(database.prepare('SELECT guest_name, message FROM submissions').all())
      .toEqual([{ guest_name: null, message: 'Casă de piatră!' }]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
