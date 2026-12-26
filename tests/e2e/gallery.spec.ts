import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';

test('a second guest sees processed uploads without reloading and opens photo and video previews', async ({ browser, page }, testInfo) => {
  const viewer = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  try {
    const gallery = await viewer.newPage();
    await gallery.clock.install();
    await gallery.goto('/w/browser-test-only');
    await expect(gallery.getByRole('link', { name: 'Galerie' })).toBeVisible();
    const home = await viewer.newPage();
    await home.clock.install();
    const initialHome = home.waitForResponse('**/api/gallery');
    await home.goto('/');
    await initialHome;
    await gallery.bringToFront();
    const initialRequest = gallery.waitForResponse((response) =>
      new URL(response.url()).pathname === '/api/gallery' && response.ok(),
    );
    await gallery.getByRole('link', { name: 'Galerie' }).click();
    await initialRequest;

    const video = testInfo.outputPath('wedding-test.mp4');
    mkdirSync(dirname(video), { recursive: true });
    execFileSync('ffmpeg', [
      '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=96x64:r=8',
      '-t', '1', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', video,
    ], { timeout: 15_000 });
    const photo = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#b9d9f3' } })
      .png().toBuffer();

    await page.goto('/w/browser-test-only');
    await page.getByRole('link', { name: 'Adaugă poze și clipuri' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Alege fișiere' }).click();
    await (await chooser).setFiles({ name: 'gallery-test.png', mimeType: 'image/png', buffer: photo });
    const nextChooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Alege fișiere' }).click();
    await (await nextChooser).setFiles(video);
    const submission = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/submissions',
    );
    await page.getByRole('button', { name: 'Trimite fișierele' }).click();
    const { files } = (await submission).postDataJSON() as { files: { id: string; name: string }[] };
    const photoId = files.find(({ name }) => name.endsWith('.png'))!.id;
    const videoId = files.find(({ name }) => name.endsWith('.mp4'))!.id;
    await expect(page.getByRole('status')).toContainText('Fișierele au fost primite.');

    const tile = (id: string) => gallery.getByRole('button').filter({
      has: gallery.locator(`img[src="/api/media/${id}/thumbnail"]`),
    });
    await expect.poll(async () => {
      const response = await gallery.request.get('/api/gallery');
      const body = await response.json() as { items: { id: string }[] };
      return body.items.map(({ id }) => id);
    }, { timeout: 10_000 }).toEqual(expect.arrayContaining([photoId, videoId]));
    await home.bringToFront();
    await home.clock.fastForward(15_000);
    const homeTile = (id: string) => home.getByRole('button').filter({
      has: home.locator(`img[src="/api/media/${id}/thumbnail"]`),
    });
    await expect(homeTile(photoId)).toBeVisible();
    await homeTile(videoId).click();
    await expect(home.getByRole('dialog').locator('video')).toHaveAttribute('src', `/api/media/${videoId}/preview`);
    await home.keyboard.press('Escape');
    await expect(homeTile(videoId)).toBeFocused();
    await gallery.bringToFront();
    // Trigger the regular 15-second poll without navigating or reloading the gallery page.
    await gallery.clock.fastForward(15_000);
    await expect(tile(photoId)).toBeVisible();
    await tile(photoId).click();
    const photoViewer = gallery.getByRole('dialog', { name: 'Fotografie din galerie' });
    await expect(photoViewer.getByRole('img')).toHaveJSProperty('naturalWidth', 32);
    await gallery.keyboard.press('Escape');
    await expect(photoViewer).toHaveCount(0);
    await expect(tile(photoId)).toBeFocused();

    await tile(videoId).click();
    const player = gallery.getByRole('dialog', { name: 'Videoclip din galerie' }).locator('video');
    await expect(player).toBeVisible();
    await expect.poll(() => player.evaluate((element) => (element as HTMLVideoElement).videoWidth)).toBe(96);
    await expect.poll(() => player.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  } finally {
    await viewer.close();
  }
});
