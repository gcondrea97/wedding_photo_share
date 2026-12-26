import { passwordHash } from '../../src/server/services/password.ts';
import sharp from 'sharp';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { driveScope, readToken } from '../../src/server/storage/credentials.ts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, expect, test, vi } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';

const exchange = vi.hoisted(() => vi.fn());
const verify = vi.hoisted(() => vi.fn());
vi.mock('google-auth-library', async importOriginal => {
  const lib = await importOriginal<typeof import('google-auth-library')>();
  return { ...lib, OAuth2Client: class extends lib.OAuth2Client {
    getToken = exchange;
    verifyIdToken = verify;
  } };
});

const origin = 'http://localhost:5173';
const callback = '/api/auth/google/callback';
const email = 'admin@example.com';
function setup(production = false, drive = false) {
  const directory = mkdtempSync(join(tmpdir(), 'admin-test-'));
  const database = openDatabase(directory);
  const url = production ? 'https://example.com' : origin;
  const config = loadConfig({
    NODE_ENV: production ? 'production' : 'test', APP_URL: url,
    DATA_DIRECTORY: directory, WEDDING_DATE: '2027-06-05', EVENT_TOKEN: 'test',
    TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    STORAGE_PROVIDER: production || drive ? 'google' : 'local', GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_REDIRECT_URI: url + callback,
    ADMIN_EMAILS: 'other@example.com, ADMIN@example.com',
  });
  let now = Date.parse('2028-01-01');
  const app = createApp({ database, config, clock: () => new Date(now) });
  const agent = request.agent(app);
  exchange.mockResolvedValue({ tokens: { id_token: 'test-id' } });
  verify.mockResolvedValue({ getPayload: () => ({ email, email_verified: true }) });
  async function start() {
    const response = await agent.get('/api/auth/google').expect(302);
    const params = new URL(response.headers.location).searchParams;
    expect(params.get('scope')).toBe('openid email');
    expect(params.get('code_challenge_method')).toBe('S256');
    return callback + '?code=test&state=' + params.get('state');
  }
  return { agent, app, start, config, database, advance: (minutes: number) => { now += minutes * 60_000; },
    [Symbol.dispose]() {
      database.close();
      rmSync(directory, { recursive: true, force: true });
    } };
}
afterEach(() => { vi.clearAllMocks(); });

test('admin remains available after guest closure and logout revokes the cookie', async () => {
  using ctx = setup();
  const { agent, app } = ctx;
  await agent.get('/w/test').expect('Location', '/closed');
  await agent.get('/api/admin/session').expect(401);
  const url = await ctx.start();
  const login = await agent.get(url).expect('Location', '/admin');
  expect(verify).toHaveBeenCalledWith({ idToken: 'test-id', audience: 'test-client' });
  const cookie = login.headers['set-cookie'][1].split(';')[0];
  await agent.get('/api/admin/session').expect(200, { email });
  await agent.get('/api/event').expect(401);
  await agent.post('/api/auth/logout').set('Origin', origin).expect(403);
  await agent.post('/api/auth/logout').set('Origin', 'https://another.example').set('X-Admin-Request', '1').expect(403);
  await agent.post('/api/auth/logout').set('Origin', origin).set('X-Admin-Request', '1').expect(204);
  await request(app).get('/api/admin/session').set('Cookie', cookie).expect(401);
});

test('rejects mismatched, cross-browser, consumed and expired OAuth state', async () => {
  using ctx = setup();
  const url = await ctx.start();
  await ctx.agent.get(url + 'extra').expect('Location', '/admin?error=login');
  await request(ctx.app).get(url).expect('Location', '/admin?error=login');
  await ctx.agent.get(url).expect('Location', '/admin');
  await ctx.agent.get(url).expect('Location', '/admin?error=login');
  const expired = await ctx.start();
  ctx.advance(11);
  await ctx.agent.get(expired).expect('Location', '/admin?error=login');
  expect(exchange).toHaveBeenCalledTimes(1);
});

test('denies unverified addresses, accounts outside the list and invalid tokens', async () => {
  using ctx = setup();
  for (const identity of [{ email, email_verified: false }, { email: 'guest@example.com', email_verified: true }]) {
    verify.mockResolvedValueOnce({ getPayload: () => identity });
    await ctx.agent.get(await ctx.start()).expect('Location', '/admin?error=denied');
    await ctx.agent.get('/api/admin/session').expect(401);
  }
  verify.mockRejectedValueOnce(new Error('invalid token'));
  await ctx.agent.get(await ctx.start()).expect('Location', '/admin?error=login');
  await ctx.agent.get('/api/admin/session').expect(401);
});

test('enforces expiry and checks the current allowlist on each request', async () => {
  using ctx = setup();
  await ctx.agent.get(await ctx.start()).expect('Location', '/admin');
  ctx.config.ADMIN_EMAILS = ['other@example.com'];
  await ctx.agent.get('/api/admin/session').expect(401);
  ctx.config.ADMIN_EMAILS.push(email);
  ctx.advance(721);
  await ctx.agent.get('/api/admin/session').expect(401);
});

test('production uses secure host-only HTTP-only session cookies', async () => {
  using ctx = setup(true);
  const start = await request(ctx.app).get('/api/auth/google');
  const state = new URL(start.headers.location).searchParams.get('state');
  const cookie = start.headers['set-cookie'][0].split(';')[0];
  const result = await request(ctx.app).get(callback).query({ state, code: 'test' }).set('Cookie', cookie);
  expect(result.headers['set-cookie'][1]).toMatch(/^__Host-wedding_admin=.*HttpOnly.*Secure.*SameSite=Lax/);
});

test('Drive consent requires the owner, CSRF header, verified email and offline scope', async () => {
  using ctx = setup(false, true);
  const { agent, config, database } = ctx;
  const path = '/api/admin/drive/connect';
  const connect = () => agent.post(path).set('Origin', origin).set('X-Admin-Request', '1');
  await connect().expect(401);
  await agent.get(await ctx.start()).expect('Location', '/admin');
  await connect().expect(403);
  config.ADMIN_EMAILS.reverse();
  await agent.post(path).expect(403);
  const begin = async () => {
    const { body } = await connect().expect(200);
    const params = new URL(body.url).searchParams;
    expect(params.get('scope')).toBe('openid email ' + driveScope);
    expect(params.get('access_type')).toBe('offline');
    return callback + '?code=demo&state=' + params.get('state');
  };
  const secret = 'offline-token-example';
  exchange.mockResolvedValue({ tokens: { id_token: 'test-id', refresh_token: secret, scope: driveScope } });
  verify.mockResolvedValueOnce({ getPayload: () => ({ email: 'other@example.com', email_verified: true }) });
  await agent.get(await begin()).expect('Location', '/admin?error=drive');
  exchange.mockResolvedValueOnce({ tokens: { id_token: 'test-id', scope: 'email', refresh_token: secret } });
  await agent.get(await begin()).expect('Location', '/admin?error=drive');
  await agent.get('/api/admin/session').expect(200, { email, driveConnected: false });
  await agent.get(await begin()).expect('Location', '/admin');
  await agent.get('/api/admin/session').expect(200, { email, driveConnected: true });
  const row = database.prepare('SELECT encrypted_refresh_token FROM google_credentials').get();
  const encrypted = Buffer.from(row!.encrypted_refresh_token as Uint8Array);
  expect(encrypted.includes(secret)).toBe(false);
  expect(readToken(config, encrypted)).toBe(secret);
  encrypted[13] ^= 1;
  expect(() => readToken(config, encrypted)).toThrow();
});

test('dashboard guards private notes, pauses access and hides both guest variants immediately', async () => {
  using ctx = setup();
  const { config, database, app, agent } = ctx;
  config.WEDDING_DATE = '2099-06-05';
  const guest = request.agent(app);
  await guest.get('/w/test').expect(302);
  for (const resource of ['stats', 'media', 'messages', 'qr', 'storage']) {
    await guest.get('/api/admin/' + resource).expect(401);
  }
  await agent.get(await ctx.start()).expect('Location', '/admin');
  const id = crypto.randomUUID();
  database.prepare("INSERT INTO submissions(id, guest_name, message, created_at) VALUES (?, 'Ana','Privat',?)")
    .run(id, new Date().toISOString());
  database.prepare(`INSERT INTO media(id,submission_id,original_name,kind,size_bytes,processing_status,created_at,
    thumbnail_path,preview_path) VALUES (?,?,'demo.png','photo',10,'ready',?,?,?)`)
    .run(id, id, new Date().toISOString(), id + '-thumb.webp', id + '.webp');
  for (const suffix of ['-thumb.webp', '.webp']) writeFileSync(join(config.DATA_DIRECTORY, 'previews', id + suffix), 'image');
  const stats = await agent.get('/api/admin/stats').expect(200);
  expect(stats.body).toMatchObject({ photos: 1, videos: 0, messages: 1 });
  expect((await agent.get('/api/admin/messages')).body.items[0]).toMatchObject({ name: 'Ana', message: 'Privat' });
  const patch = (path: string) => agent.patch('/api/admin/' + path).set('Origin', origin).set('X-Admin-Request', '1');
  await agent.patch('/api/admin/settings').send({ uploadsEnabled: false }).expect(403);
  await patch('settings').send({ uploadsEnabled: 'yes' }).expect(400);
  const path = 'media/' + id;
  await guest.get('/api/' + path + '/preview').expect(200);
  await patch(path).send({ hidden: true }).expect(204);
  await guest.get('/api/gallery').expect(200, { items: [], nextCursor: null });
  for (const variant of ['/preview', '/thumbnail']) {
    await guest.get('/api/' + path + variant).expect(404);
    await agent.get('/api/admin/' + path + variant).expect(200);
  }
  expect((await agent.get('/api/admin/media')).body.items[0].hidden).toBe(1);
  await patch(path).send({ hidden: false }).expect(204);
  await guest.get('/api/' + path + '/preview').expect(200);
  await patch('settings').send({ galleryEnabled: false, uploadsEnabled: false }).expect(204);
  await guest.get('/api/' + path + '/thumbnail').expect(403);
  expect((await guest.get('/api/event')).body.uploadsEnabled).toBe(false);
  await agent.get('/api/admin/storage').expect(200, { status: 'local' });
});

test('both QR formats decode to the configured invitation, independent of request host', async () => {
  using ctx = setup();
  await ctx.agent.get(await ctx.start()).expect('Location', '/admin');
  for (const format of ['png', 'svg']) {
    const qr = await ctx.agent.get('/api/admin/qr?format=' + format).set('Host', 'unrelated.example')
      .expect(200).expect('Cache-Control', 'no-store');
    const { data, info } = await sharp(Buffer.isBuffer(qr.body) ? qr.body : Buffer.from(qr.text))
      .resize(600, 600, { kernel: 'nearest' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const jsQR: typeof import('jsqr').default = createRequire(import.meta.url)('jsqr');
    expect(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data).toBe(origin + '/w/test');
  }
  ctx.config.EVENT_TOKEN = undefined;
  await ctx.agent.get('/api/admin/qr').expect(409);
});

test('admin retries transient failures without reprocessing rejected uploads', async () => {
  using ctx = setup();
  const { agent, database } = ctx;
  database.exec(`INSERT INTO submissions(id, created_at) VALUES ('s','now');
    INSERT INTO media(id, submission_id, kind, size_bytes, original_name, created_at, processing_status) VALUES
      ('a','s','photo',5,'a.png','now','failed'), ('b','s','photo',5,'b.png','now','rejected');
    INSERT INTO jobs(id, kind, media_id, status, next_attempt_at, attempts) VALUES
      ('a','preview','a','failed','now',3), ('b','preview','b','failed','now',1), ('c','archive','a','pending','later',4)`);
  await agent.patch('/api/admin/jobs/retry').expect(401);
  await agent.get(await ctx.start()).expect('Location', '/admin');
  const stats = await agent.get('/api/admin/stats').expect(200);
  expect(stats.body.jobs).toContainEqual(expect.objectContaining({ kind: 'preview', rejected: 1, failed: 1 }));
  await agent.patch('/api/admin/jobs/retry').expect(403);
  await agent.patch('/api/admin/jobs/retry').set('Origin', origin).set('X-Admin-Request', '1').expect(204);
  expect(database.prepare('SELECT status,attempts FROM jobs ORDER BY id').all()).toEqual([
    { status: 'pending', attempts: 0 }, { status: 'failed', attempts: 1 }, { status: 'pending', attempts: 0 },
  ]);
});

test('Drive consent is bound to the local admin and cannot initiate a transfer', async () => {
  using ctx = setup();
  const { config, database } = ctx;
  config.ADMIN_PASSWORD_HASH = await passwordHash('local test password');
  config.ADMIN_EMAILS = [email];
  const agent = request.agent(createApp({ config, database }));
  const headers = { Origin:origin, 'X-Admin-Request':'1' };
  await agent.post('/api/auth/password').set(headers).send({password:'local test password'}).expect(204);
  const connect = await agent.post('/api/admin/drive/connect').set(headers).expect(200);
  const state = new URL(connect.body.url).searchParams.get('state');
  exchange.mockResolvedValue({ tokens:{ id_token:'test-id',refresh_token:'refresh',scope:driveScope } });
  await agent.get(callback+'?code=test&state='+state).expect('Location','/admin');
  await agent.get('/api/admin/session').expect(200,{local:true,email:'Administrator',driveConnected:true});
  await agent.get('/api/admin/transfer').expect(200).expect(r=>{ expect(r.body.state).toBe('idle'); });
});
