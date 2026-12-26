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
  const upload = page.getByRole('link', { name: 'Încarcă fotografii și videoclipuri' });
  await expect(upload).toBeVisible();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const link of await page.getByRole('navigation').getByRole('link').all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(48);
    }
  }

  await expect(upload).toHaveAttribute('href', '/upload');
  await expect(page.getByRole('link', { name: 'Lasă-ne un mesaj' })).toHaveAttribute('href', '/message');
  await page.getByRole('link', { name: 'Vezi galeria' }).click();
  await expect(page).toHaveURL('/gallery');
  await expect(page.getByRole('heading', { name: 'Galerie' })).toBeVisible();
});
