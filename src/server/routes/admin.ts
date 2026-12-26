import { dashboardRoutes } from './dashboard.ts';
import { driveScope, storeToken } from '../storage/credentials.ts';
import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { matchesPassword } from '../services/password.ts';
import { rateLimit } from '../services/limits.ts';
import { Router, json, type Request, type RequestHandler, type Response } from 'express';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { AppConfig } from '../services/event.ts';

const loginAge = 10 * 60_000;
const sessionAge = 12 * 60 * 60_000;
const randomToken = () => randomBytes(32).toString('base64url');
const digest = (token: string) => createHash('sha256').update(token).digest('base64url');

function readCookie(request: Request, name: string) {
  return request.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='))?.slice(name.length + 1);
}

export function createAdminRoutes(database: DatabaseSync, config: AppConfig, clock = () => new Date()) {
  const router = Router();
  const origin = new URL(config.APP_URL).origin;
  const secure = config.NODE_ENV === 'production' || origin.startsWith('https://');
  const cookie = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  const prefix = secure ? '__Host-' : '';
  const sessionName = prefix + 'wedding_admin';
  const verifierName = prefix + 'wedding_verifier';
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REDIRECT_URI: redirectUri } = config;
  const google = clientId && clientSecret && redirectUri && config.ADMIN_EMAILS.length
    ? new OAuth2Client({ clientId, clientSecret, redirectUri }) : undefined;

  router.use(['/api/auth', '/api/admin'], (_request, response, next) => {
    response.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  const password = config.ADMIN_PASSWORD_HASH;
  // Password rotation invalidates every local session, including pending Drive consent.
  const localIdentity = password ? 'local:' + digest(password) : undefined;
  const driveEnabled = Boolean(google && config.TOKEN_ENCRYPTION_KEY && (password || config.STORAGE_PROVIDER === 'google'));

  function startLogin(response: Response, driveSession: string | null = null) {
    if (!google) { response.redirect('/admin?error=setup'); return; }
    const state = randomToken();
    const verifier = randomToken();
    const challenge = digest(verifier);
    const now = clock();
    database.prepare('DELETE FROM admin_login_attempts WHERE expires_at <= ?').run(now.toISOString());
    database.prepare('INSERT INTO admin_login_attempts (state, challenge, expires_at, drive_session) VALUES (?, ?, ?, ?)')
      .run(state, challenge, new Date(now.getTime() + loginAge).toISOString(), driveSession);
    response.cookie(verifierName, verifier, { ...cookie, maxAge: loginAge });
    return google.generateAuthUrl({
      scope: driveSession ? ['openid', 'email', driveScope] : ['openid', 'email'], state,
      ...(driveSession ? { access_type: 'offline', prompt: 'consent', login_hint: config.ADMIN_EMAILS[0] }
        : { prompt: 'select_account' }),
      code_challenge: challenge, code_challenge_method: CodeChallengeMethod.S256,
    });
  }

  router.get('/api/auth/google', (_request, response) => {
    if (password) return response.sendStatus(404);
    const url = startLogin(response);
    if (url) response.redirect(url);
  });

  router.get('/api/auth/google/callback', async (request, response) => {
    const { state, code } = request.query;
    const verifier = readCookie(request, verifierName);
    const attempt = verifier && typeof state === 'string' ? database.prepare(`
      DELETE FROM admin_login_attempts WHERE state = ? AND challenge = ? AND expires_at > ?
      RETURNING drive_session`).get(state, digest(verifier), clock().toISOString()) : undefined;
    if (!attempt || !google || !verifier) return response.redirect('/admin?error=login');
    response.clearCookie(verifierName, cookie);
    const failure = attempt.drive_session ? '/admin?error=drive' : '/admin?error=login';
    if (typeof code !== 'string' || !code) return response.redirect(failure);

    let email: string | undefined;
    try {
      const { tokens } = await google.getToken({ code, codeVerifier: verifier });
      if (!tokens.id_token) return response.redirect(failure);
      const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const identity = ticket.getPayload();
      if (identity?.email_verified === true) email = identity.email?.toLowerCase();
      if (attempt.drive_session) {
        const session = readCookie(request, sessionName);
        if (!session || digest(session) !== attempt.drive_session || !driveEnabled ||
            email !== config.ADMIN_EMAILS[0] || !tokens.refresh_token || !tokens.scope?.split(' ').includes(driveScope) ||
            !database.prepare('SELECT 1 FROM admin_sessions WHERE id = ? AND email = ? AND expires_at > ?')
              .get(attempt.drive_session, localIdentity ?? email, clock().toISOString())) {
          return response.redirect(failure);
        }
        storeToken(database, config, tokens.refresh_token);
        return response.redirect('/admin');
      }
    } catch {
      return response.redirect(failure);
    }
    if (password || !email || !config.ADMIN_EMAILS.includes(email)) return response.redirect('/admin?error=denied');

    createSession(request, response, email);
    response.redirect('/admin');
  });

  function createSession(request: Request, response: Response, email: string) {
    const now = clock();
    const token = randomToken();
    const previous = readCookie(request, sessionName);
    database.prepare('DELETE FROM admin_sessions WHERE expires_at <= ? OR id = ?')
      .run(now.toISOString(), previous ? digest(previous) : null);
    database.prepare('INSERT INTO admin_sessions (id, email, expires_at) VALUES (?, ?, ?)')
      .run(digest(token), email, new Date(now.getTime() + sessionAge).toISOString());
    response.cookie(sessionName, token, { ...cookie, maxAge: sessionAge });
  }

  let verifying = false;
  router.post('/api/auth/password', rateLimit(5, clock), json({ limit: '2kb' }), async (request, response) => {
    if (!password || !localIdentity) return response.sendStatus(404);
    if (request.get('Origin') !== origin || request.get('X-Admin-Request') !== '1') return response.sendStatus(403);
    if (verifying) return response.sendStatus(429);
    const value = request.body?.password;
    if (typeof value !== 'string' || value.length > 256) return response.sendStatus(400);
    verifying = true;
    try {
      if (!await matchesPassword(value, password)) return response.sendStatus(401);
      createSession(request, response, localIdentity);
      return response.sendStatus(204);
    } finally { verifying = false; }
  });

  const requireAdmin: RequestHandler = (request, response, next) => {
    const token = readCookie(request, sessionName);
    const session = token && (google || password) ? database.prepare('SELECT id, email FROM admin_sessions WHERE id = ? AND expires_at > ?')
      .get(digest(token), clock().toISOString()) : undefined;
    if (typeof session?.email !== 'string' || (localIdentity ? session.email !== localIdentity : !config.ADMIN_EMAILS.includes(session.email))) {
      response.status(401).json({ error: 'admin_session_required', configured: Boolean(google || password), ...(password && { local: true }) });
      return;
    }
    // Same-origin fetch only. A cross-site form cannot set the custom header.
    if (!['GET', 'HEAD'].includes(request.method) &&
        (request.get('Origin') !== origin || request.get('X-Admin-Request') !== '1')) {
      response.status(403).json({ error: 'invalid_origin_or_header' });
      return;
    }
    response.locals.admin = session;
    next();
  };

  router.use('/api/admin', requireAdmin, dashboardRoutes(database, config, clock));
  router.get('/api/admin/session', (_request, response) => {
    const { email } = response.locals.admin;
    const owner = driveEnabled && email === (localIdentity ?? config.ADMIN_EMAILS[0]);
    response.json({ email: localIdentity ? 'Administrator' : email, ...(localIdentity && { local: true }), ...(owner ? {
      driveConnected: Boolean(database.prepare('SELECT 1 FROM google_credentials WHERE id = 1').get()),
    } : {}) });
  });
  router.post('/api/admin/drive/connect', (_request, response) => {
    if (!driveEnabled || response.locals.admin.email !== (localIdentity ?? config.ADMIN_EMAILS[0])) {
      return response.sendStatus(403);
    }
    response.json({ url: startLogin(response, response.locals.admin.id) });
  });
  router.post('/api/auth/logout', requireAdmin, (_request, response) => {
    database.prepare('DELETE FROM admin_sessions WHERE id = ?').run(response.locals.admin.id);
    response.clearCookie(sessionName, cookie);
    response.sendStatus(204);
  });
  return router;
}
