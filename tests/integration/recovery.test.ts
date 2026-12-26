import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, expect, test, vi } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import * as capacity from '../../src/server/services/capacity.ts';
import { manageUploads, startRecovery } from '../../src/server/services/recovery.ts';

const sample = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=', 'base64');
const file = (size = sample.length) => ({ id: randomUUID(), name: 'test.png', type: 'image/png', size });
const batch = (size?: number) => ({ id: randomUUID(), files: [file(size)] });
const message = () => ({ id: randomUUID(), message: 'Test', files: [] });
function setup(google = false) {
  const dir = mkdtempSync(join(tmpdir(), 'recovery-'));
  const config = loadConfig({
    NODE_ENV: 'test', EVENT_TOKEN: 'invite-only', DATA_DIRECTORY: dir,
    STORAGE_PROVIDER: google ? 'google' : 'local', GOOGLE_CLIENT_ID: 'test-id', GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback', ADMIN_EMAILS: 'owner@example.com',
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  });
  const database = openDatabase(dir);
  let now = Date.now();
  const clock = () => new Date(now);
  const app = createApp({ database, config, clock });
  return { app, config, database, clock, advance: (seconds: number) => { now += seconds * 1000; },
    async guest() {
      const guest = request.agent(app);
      await guest.get('/w/invite-only').expect(302);
      return guest;
    },
    [Symbol.dispose]() {
      if (database.isOpen) database.close();
      rmSync(dir, { recursive: true, force: true });
    } };
}

afterEach(() => { vi.restoreAllMocks(); });

test('recovery after restart preserves completed originals and only cleans abandoned partial transfers', async () => {
  using ctx = setup(true);
  vi.spyOn(capacity, 'driveSpace').mockResolvedValue(1e9);
  const guest = await ctx.guest();
  const files = [file(), file(), file(), file()];
  await guest.post('/api/submissions').send({ id: randomUUID(), files }).expect(201);
  const paths = files.map(item => join(ctx.config.DATA_DIRECTORY, 'uploads', item.id));
  const tus = { 'Tus-Resumable': '1.0.0' };
  for (const item of files) {
    await guest.post('/api/uploads').set(tus).set('X-Upload-Id', item.id)
      .set('Upload-Length', String(sample.length)).expect(201);
  }
  writeFileSync(paths[0], sample);
  writeFileSync(paths[1], sample.subarray(0, 10));
  writeFileSync(paths[2], sample.subarray(0, 20));
  ctx.advance(23 * 3600);
  await guest.patch('/api/uploads/' + files[3].id).set(tus).set('Content-Type', 'application/offset+octet-stream')
    .set('Upload-Offset', '0').send(sample.subarray(0, 20)).expect(204);
  ctx.database.close();
  ctx.advance(3601);
  using db = openDatabase(ctx.config.DATA_DIRECTORY);
  const manager = manageUploads(db, ctx.config, ctx.clock);
  manager.active.add(files[2].id);
  const stop = startRecovery(manager);
  await stop();
  expect(readFileSync(paths[0])).toEqual(sample);
  expect(manager.getSlot(files[0].id)?.status).toBe('received');
  expect(existsSync(paths[1])).toBe(false);
  expect(existsSync(paths[1] + '.json')).toBe(false);
  expect(existsSync(paths[2])).toBe(true);
  expect(existsSync(paths[3])).toBe(true);
  manager.active.clear();
  await manager.sweep();
  expect(existsSync(paths[2])).toBe(false);
  expect(existsSync(paths[3])).toBe(true);
  expect(readFileSync(paths[0])).toEqual(sample);
  expect(db.prepare("SELECT count(*) n FROM jobs WHERE kind='archive' AND status='pending'").get()?.n).toBe(1);
});

test('Drive outage and full quota refuse new batches without blocking messages or existing registrations', async () => {
  using ctx = setup(true);
  const guest = await ctx.guest();
  const first = batch(100);
  await guest.post('/api/submissions').send(first).expect(503);
  const check = vi.spyOn(capacity, 'driveSpace').mockResolvedValue(150);
  await guest.post('/api/submissions').send(first).expect(201);
  await guest.post('/api/submissions').send(batch(51)).expect(507);
  check.mockRejectedValue(new Error('offline'));
  await guest.post('/api/submissions').send(first).expect(200);
  await guest.post('/api/submissions').send(message()).expect(201);
  expect(ctx.database.prepare('SELECT count(*) n FROM upload_sessions').get()?.n).toBe(1);
});

test('competing submissions reserve the remaining space once', async () => {
  using ctx = setup(true);
  const guest = await ctx.guest();
  vi.spyOn(capacity, 'driveSpace').mockResolvedValue(100);
  const results = await Promise.all([1, 2].map(() => guest.post('/api/submissions').send(batch(80))));
  expect(results.map(r => r.status).sort()).toEqual([201, 507]);
});

test('a session hitting its submission limit does not block others sharing the same IP', async () => {
  using ctx = setup();
  const guest = await ctx.guest();
  const second = await ctx.guest();
  for (let i = 0; i < 30; i++) await guest.post('/api/submissions').send(message()).expect(201);
  await guest.post('/api/submissions').send(message()).expect(429).expect('Retry-After', '60');
  await second.post('/api/submissions').send(message()).expect(201);
  ctx.advance(61);
  await guest.post('/api/submissions').send(message()).expect(201);
});

test('invalid request contents and invitation secrets stay out of responses and error logs', async () => {
  using ctx = setup();
  const log = vi.spyOn(console, 'error');
  const guest = await ctx.guest();
  await guest.post('/api/submissions').type('json').send('{"message":"private-note"').expect(400, { error: 'invalid_request' });
  await request(ctx.app).get('/w/%ZZinvite-only').expect(400, { error: 'invalid_request' });
  expect(log).not.toHaveBeenCalled();
});

test('disk exhaustion rejects new slots and a paused chunk resumes after space is freed', async () => {
  using ctx = setup();
  const guest = await ctx.guest();
  const check = vi.spyOn(capacity, 'freeDisk').mockReturnValue(sample.length);
  const input = batch();
  const id = input.files[0].id;
  await guest.post('/api/submissions').send(input).expect(201);
  await guest.post('/api/submissions').send(batch(1)).expect(507);
  const tus = { 'Tus-Resumable': '1.0.0' };
  await guest.post('/api/uploads').set(tus).set('X-Upload-Id', id).set('Upload-Length', String(sample.length)).expect(201);
  const patch = (offset: number, bytes: Buffer) => guest.patch('/api/uploads/' + id).set(tus)
    .set('Content-Type', 'application/offset+octet-stream').set('Upload-Offset', String(offset)).send(bytes);
  await patch(0, sample.subarray(0, 10)).expect(204);
  check.mockReturnValue(0);
  await patch(10, sample.subarray(10)).expect(507);
  await guest.head('/api/uploads/' + id).set(tus).expect('Upload-Offset', '10');
  check.mockReturnValue(1000);
  await patch(10, sample.subarray(10)).expect(204);
  expect(readFileSync(join(ctx.config.DATA_DIRECTORY, 'uploads', id))).toEqual(sample);
});

test('the same guest resumes a partial tus transfer after the server and database reopen', async () => {
  using ctx = setup();
  const invitation = await request(ctx.app).get('/w/invite-only').expect(302);
  const cookie = invitation.headers['set-cookie'][0].split(';')[0];
  const tus = { Cookie: cookie, 'Tus-Resumable': '1.0.0' };
  const submission = batch();
  const id = submission.files[0].id;
  const path = '/api/uploads/' + id;
  await request(ctx.app).post('/api/submissions').set('Cookie', cookie).send(submission).expect(201);
  await request(ctx.app).post('/api/uploads').set(tus).set('X-Upload-Id', id)
    .set('Upload-Length', String(sample.length)).expect(201);
  await request(ctx.app).patch(path).set(tus).set('Content-Type', 'application/offset+octet-stream')
    .set('Upload-Offset', '0').send(sample.subarray(0, 20)).expect(204);
  ctx.database.close();

  using database = openDatabase(ctx.config.DATA_DIRECTORY);
  const uploads = manageUploads(database, ctx.config, ctx.clock);
  await uploads.sweep();
  const reopened = createApp({ database, config: ctx.config, clock: ctx.clock, uploads });
  await request(reopened).head(path).set(tus).expect(200).expect('Upload-Offset', '20');
  await request(reopened).patch(path).set(tus).set('Content-Type', 'application/offset+octet-stream')
    .set('Upload-Offset', '20').send(sample.subarray(20)).expect(204);
  await request(reopened).post('/api/submissions').set('Cookie', cookie).send(submission).expect(200);
  expect(readFileSync(join(ctx.config.DATA_DIRECTORY, 'uploads', id))).toEqual(sample);
  expect(database.prepare('SELECT media_id, status FROM jobs').all()).toEqual([{ media_id: id, status: 'pending' }]);
});
