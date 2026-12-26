import { expect, test } from '@playwright/test';

test('the production server renders the React frontend and serves the API', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Amintiri de la nuntă' })).toBeVisible();

  const response = await page.request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });

  const missing = await page.request.get('/api/missing');
  expect(missing.status()).toBe(404);
});

test('the invitation opens the guest homepage and the closed page has a clear message', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('scanează codul QR');
  await page.goto('/w/browser-test-only');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('status')).toHaveCount(0);

  await page.goto('/closed');
  await expect(page.getByRole('status')).toContainText('Accesul invitaților s-a încheiat');
});

test('the guest homepage fits the planned widths and links to all three actions', async ({ page }) => {
  await page.goto('/w/browser-test-only');
  const upload = page.getByRole('link', { name: 'Adaugă poze și clipuri' });
  await expect(upload).toBeVisible();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const link of await page.getByRole('navigation').getByRole('link').all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    }
  }

  await expect(upload).toHaveAttribute('href', '/upload');
  await expect(page.getByRole('link', { name: 'Lasă un mesaj' })).toHaveAttribute('href', '/message');
  await page.getByRole('link', { name: 'Galerie' }).click();
  await expect(page).toHaveURL('/gallery');
  await expect(page.getByRole('heading', { name: 'Galerie' })).toBeVisible();
});

test('home limits the album, preserves the upload action and clears previews when paused', async ({ page }) => {
  await page.clock.install();
  let paused = false;
  await page.route('**/api/gallery', route => route.fulfill(paused ? { status: 403 } : {
    json: {
      items: Array.from({ length: 14 }, (_, id) => ({
        id: String(id), kind: 'photo', thumbnailUrl: '/wedding-garden.webp', previewUrl: '/wedding-garden.webp',
      })), nextCursor: null,
    },
  }));
  await page.goto('/w/browser-test-only');
  const tiles = page.getByRole('button', { name: /Deschide fotografia/ });
  await expect(tiles).toHaveCount(12);
  for (const width of [320, 390, 768, 960, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const upload = page.getByRole('link', { name: 'Adaugă poze și clipuri' });
    await expect(upload).toBeInViewport();
    await upload.click({ trial: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const tile of await tiles.all()) await tile.click({ trial: true });
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await tiles.first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  paused = true;
  await page.clock.fastForward(15_000);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(tiles).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Galeria este momentan indisponibilă.');
});

test('home does not fetch disabled gallery or offer paused uploads', async ({ page }) => {
  let requests = 0;
  page.on('request', request => { if (request.url().endsWith('/api/gallery')) requests++; });
  await page.route('**/api/event', route => route.fulfill({ json: {
    coupleNames: 'Ana & Dan', weddingDate: '2099-06-05', uploadsEnabled: false, galleryEnabled: false,
  } }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Ana & Dan' })).toBeVisible();
  await expect(page.getByText('5 iunie 2099')).toBeVisible();
  await expect(page.getByRole('link')).toHaveCount(1);
  await expect(page.getByRole('link')).toHaveAttribute('href', '/message');
  expect(requests).toBe(0);
});
