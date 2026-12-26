import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';

test('invitation establishes a guest session and applies settings and local expiration', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-guest-'));
  try {
    using database = openDatabase(directory);
    const config = loadConfig({
      NODE_ENV: 'test',
      EVENT_TOKEN: 'test-invitation',
      DATA_DIRECTORY: directory,
      WEDDING_DATE: '2027-02-27',
      WEDDING_TIMEZONE: 'Europe/Bucharest',
    });
    let now = new Date('2027-03-28T20:59:59Z');
    const app = createApp({ database, config, clock: () => now });
    const guest = request.agent(app);

    await guest.get('/api/event').expect(401);
    const invalid = await guest.get('/w/invalid').expect(404);
    expect(invalid.headers['set-cookie']).toBeUndefined();

    const invitation = await guest.get('/w/test-invitation').expect(302).expect('Location', '/');
    expect(invitation.headers['set-cookie'][0]).toMatch(/HttpOnly.*SameSite=Lax/);
    await guest.get('/api/event').expect(200).expect({
      closed: false,
      coupleNames: null,
      weddingDate: '2027-02-27',
      welcomeMessage: null,
      uploadsEnabled: true,
      galleryEnabled: true,
      uploadLimits: { photoBytes: 30_000_000, videoBytes: 200_000_000, videoSeconds: 60 },
    });
    await request(app).get('/api/event').expect(401);

    database.exec('UPDATE settings SET uploads_enabled = 0, gallery_enabled = 0 WHERE id = 1');
    const paused = await guest.get('/api/event').expect(200);
    expect(paused.body).toMatchObject({ uploadsEnabled: false, galleryEnabled: false });

    now = new Date('2027-03-28T21:00:00Z');
    await guest.get('/api/event').expect(410);
    await request(app).get('/w/test-invitation').expect(302).expect('Location', '/closed');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
