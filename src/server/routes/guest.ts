import { rateLimit } from '../services/limits.ts';
import { manageUploads } from '../services/recovery.ts';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import { readEvent } from '../services/event.ts';
import type { AppConfig } from '../services/event.ts';
import { createUploadRoutes } from './uploads.ts';
import { createGalleryRoutes } from './gallery.ts';

const sessionAge = 30 * 86_400_000;
const cookieName = 'wedding_guest';

function matchesInvitation(candidate: string, token: string) {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(candidate), hash(token));
}

export function createGuestRoutes(database: DatabaseSync, config: AppConfig, clock = () => new Date(),
  manager = manageUploads(database, config, clock)) {
  const router = Router();
  const token = config.EVENT_TOKEN;
  const sessionDigest = (value: string, key: string) =>
    createHmac('sha256', key).update(value).digest('hex');
  const getEvent = () => readEvent(database, config, clock());

  function findSession(request: Request) {
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)wedding_guest=([\w-]{43})(?:;|$)/)?.[1];
    if (!cookie || !token) return undefined;
    return database.prepare('SELECT id FROM guest_sessions WHERE token_digest = ? AND expires_at > ?')
      .get(sessionDigest(cookie, token), clock().toISOString());
  }

  router.get('/w/:eventToken', rateLimit(1200, clock), (request, response) => {
    response.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (!token || typeof request.params.eventToken !== 'string' || !matchesInvitation(request.params.eventToken, token)) {
      response.status(404).type('text').send('Invitația nu este validă.');
      return;
    }
    if (getEvent().closed) {
      response.redirect('/closed');
      return;
    }
    if (!findSession(request)) {
      const sessionToken = randomBytes(32).toString('base64url');
      const now = clock();
      database.prepare('DELETE FROM guest_sessions WHERE expires_at <= ?').run(now.toISOString());
      database.prepare('INSERT INTO guest_sessions (id, token_digest, expires_at) VALUES (?, ?, ?)')
        .run(randomUUID(), sessionDigest(sessionToken, token), new Date(now.getTime() + sessionAge).toISOString());
      response.cookie(cookieName, sessionToken, {
        httpOnly: true,
        secure: config.NODE_ENV === 'production' || new URL(config.APP_URL).protocol === 'https:',
        sameSite: 'lax',
        path: '/',
        maxAge: sessionAge,
      });
    }
    response.redirect('/');
  });

  const sessionLimit = rateLimit(1200, clock);
  const requireGuest: RequestHandler = (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    const session = findSession(request);
    if (!session) {
      response.status(401).json({ error: 'guest_session_required' });
      return;
    }
    const event = getEvent();
    if (event.closed) {
      response.status(410).json({ error: 'event_closed' });
      return;
    }
    response.locals.guestSessionId = session.id;
    response.locals.uploadsEnabled = event.uploadsEnabled;
    response.locals.galleryEnabled = event.galleryEnabled;
    sessionLimit(request, response, next);
  };

  router.get('/api/event', requireGuest, (_request, response) => {
    response.json(getEvent());
  });

  router.use(createUploadRoutes(database, config, requireGuest, clock, manager));
  router.use(createGalleryRoutes(database, config, requireGuest));

  return router;
}
