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
