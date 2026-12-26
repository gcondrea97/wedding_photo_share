import { expect, test } from '@playwright/test';

test('a guest can prepare a batch and correct an oversized selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('/api/event', async (route) => {
    const response = await route.fetch();
    const event = await response.json();
    await route.fulfill({ response, json: { ...event, uploadLimits: { ...event.uploadLimits, photoBytes: 1_000 } } });
  });
  await page.goto('/w/browser-test-only');
  await page.getByRole('link', { name: 'Încarcă fotografii și videoclipuri' }).click();
  await expect(page.getByText('Numele și mesajul rămân private.', { exact: false })).toBeVisible();

  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Alege fișiere' }).click();
  await (await picker).setFiles([
    { name: 'dans.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(20) },
    { name: 'clip.mov', mimeType: 'video/quicktime', buffer: Buffer.alloc(20) },
    { name: 'mare.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(1001) },
  ]);

  const files = page.getByRole('list', { name: 'Fișiere selectate' });
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('alert')).toContainText('mare.jpg');
  await expect(page.getByRole('alert')).toContainText('depășește limita');

  const retryPicker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Alege din nou' }).click();
  await (await retryPicker).setFiles({ name: 'mic.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(20) });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(files.getByRole('listitem')).toHaveCount(3);
  await page.getByRole('button', { name: 'Elimină dans.jpg' }).click();
  await expect(files.getByRole('listitem')).toHaveCount(2);
  await expect(files.getByText('dans.jpg')).toHaveCount(0);

  await page.getByLabel('Numele tău (opțional)').fill('Invitat');
  await page.getByLabel('Mesajul tău (opțional)').fill('Casă de piatră!');
  await expect(page.getByRole('button', { name: 'Trimite fișierele' })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('a guest submits a photo through the upload form', async ({ page }) => {
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLuoAAAAASUVORK5CYII=', 'base64');
  await page.goto('/w/browser-test-only');
  await page.getByRole('link', { name: 'Încarcă fotografii și videoclipuri' }).click();
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Alege fișiere' }).click();
  await (await picker).setFiles({ name: 'nuntă.png', mimeType: 'image/png', buffer: photo });
  await page.getByRole('button', { name: 'Trimite fișierele' }).click();
  await expect(page.getByRole('status')).toContainText('Fișierele au fost primite.');
});
