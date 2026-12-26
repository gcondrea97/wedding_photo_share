import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mock } from 'node:test';
import { expect, test } from '@playwright/test';
import { OAuth2Client } from 'google-auth-library';
import sharp from 'sharp';
import { createApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import { startPreviewWorker } from '../../src/server/workers/preview-worker.ts';

test('a guest follows the generated QR and the couple moderates their submission privately', async ({ browser, page }) => {
  test.setTimeout(60_000);
  // A separate loopback server prevents moderation from interfering with parallel guest tests.
  const dir = mkdtempSync(join(tmpdir(), 'wedding-journey-'));
  const server = createServer();
  const admin = await browser.newContext();
  let stopWorker: (() => Promise<void>) | undefined;
  const db = openDatabase(dir);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test port');
    const origin = 'http://127.0.0.1:' + address.port;
    const email = 'owner@example.com';
    const callback = origin + '/api/auth/google/callback';
    const config = loadConfig({
      NODE_ENV: 'test', DATA_DIRECTORY: dir, APP_URL: origin, EVENT_TOKEN: 'journey-only',
      GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', GOOGLE_REDIRECT_URI: callback,
      ADMIN_EMAILS: email, WEDDING_DATE: '2099-06-05',
    });
    // Redirect directly to the real callback. Browser routing cannot intercept every
    // step of a redirect chain and must never send a test login to Google.
    mock.method(OAuth2Client.prototype, 'generateAuthUrl', ({ state }: { state: string }) =>
      callback + '?code=test&state=' + encodeURIComponent(state));
    mock.method(OAuth2Client.prototype, 'getToken', async () => ({ tokens: { id_token: 'test-id' } }));
    mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
      getPayload: () => ({ email, email_verified: true }),
    }));
    server.on('request', createApp({ database: db, config, clientDirectory: resolve('dist/client') }));
    stopWorker = startPreviewWorker(db, config);
    const couple = await admin.newPage();
    await couple.goto(origin + '/admin');
    await couple.getByRole('link', { name: 'Continuă cu Google' }).click();
    await expect(couple.getByText(email)).toBeVisible();
    const button = (name: string) => couple.getByRole('button', { name, exact: true });
    await button('Cod QR').click();
    const link = await couple.getByRole('link', { name: 'Descarcă PNG' }).getAttribute('href');
    const qr = await admin.request.get(origin + link);
    expect(qr.ok()).toBe(true);
    const jsQR: typeof import('jsqr').default = createRequire(import.meta.url)('jsqr');
    const { data, info } = await sharp(await qr.body()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const invitation = jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data;
    expect(invitation).toBe(origin + '/w/journey-only');

    await page.setViewportSize({ width: 390, height: 844 });
    expect((await page.goto(origin + '/w/invalid'))?.status()).toBe(404);
    expect((await page.request.get(origin + '/api/event')).status()).toBe(401);
    await page.goto(invitation!);
    await page.getByRole('link', { name: 'Adaugă poze și clipuri' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Alege fișiere' }).click();
    await (await chooser).setFiles(['tests/fixtures/synthetic.heic', 'tests/fixtures/rotated.heic']);
    await page.getByLabel('Numele tău (opțional)').fill('Invitat de test');
    await page.getByLabel('Mesajul tău (opțional)').fill('Mesaj privat de test');
    await page.getByRole('button', { name: 'Trimite fișierele' }).click();
    await expect(page.getByRole('status')).toContainText('Fișierele au fost primite.');
    const gallery = async () => (await page.request.get(origin + '/api/gallery')).json();
    await expect.poll(async () => (await gallery()).items.length, { timeout: 15_000 }).toBe(2);
    expect(JSON.stringify(await gallery())).not.toMatch(/Invitat de test|Mesaj privat de test|\.heic/);
    expect((await page.request.get(origin + '/api/admin/messages')).status()).toBe(401);
    await button('Mesaje').click();
    await expect(couple.getByText('Invitat de test')).toBeVisible();
    await expect(couple.getByText('Mesaj privat de test')).toBeVisible();
    await button('Fișiere').click();
    const entry = couple.getByRole('listitem').filter({ hasText: 'rotated.heic' });
    const thumbnail = await entry.locator('img').getAttribute('src');
    const guestUrl = origin + thumbnail!.replace('/api/admin/', '/api/');
    expect((await page.request.get(guestUrl)).status()).toBe(200);
    await entry.getByRole('button', { name: 'Ascunde din galerie' }).click();
    await expect(entry.getByRole('button', { name: 'Arată în galerie' })).toBeVisible();
    expect((await gallery()).items).toHaveLength(1);
    expect((await page.request.get(guestUrl)).status()).toBe(404);
    await entry.getByRole('button', { name: 'Arată în galerie' }).click();
    await expect(entry.getByRole('button', { name: 'Ascunde din galerie' })).toBeVisible();
    expect((await gallery()).items).toHaveLength(2);
    expect((await page.request.get(guestUrl)).status()).toBe(200);
    await button('Deconectare').click();
    await expect(couple.getByRole('link', { name: 'Continuă cu Google' })).toBeVisible();
    expect((await admin.request.get(origin + '/api/admin/stats')).status()).toBe(401);
  } finally {
    await admin.close();
    await stopWorker?.();
    await new Promise<void>(done => server.close(() => done()));
    mock.restoreAll();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
