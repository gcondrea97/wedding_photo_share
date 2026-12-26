import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import { startPreviewWorker } from '../../src/server/workers/preview-worker.ts';

test('recovers the persistent queue and generates private previews without modifying the originals', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-previews-'));
  const config = loadConfig({ NODE_ENV: 'test', DATA_DIRECTORY: directory });
  const fixtures = [
    { id: randomUUID(), kind: 'photo', name: 'rotated.jpg', expected: 'ready' },
    { id: randomUUID(), kind: 'photo', name: 'sample.png', expected: 'ready' },
    { id: randomUUID(), kind: 'photo', name: 'sample.webp', expected: 'ready' },
    { id: randomUUID(), kind: 'photo', name: 'sample.heic', expected: 'ready' },
    { id: randomUUID(), kind: 'video', name: 'sample.mov', expected: 'ready' },
    { id: randomUUID(), kind: 'video', name: 'long.mp4', expected: 'rejected' },
    { id: randomUUID(), kind: 'photo', name: 'broken.png', expected: 'rejected' },
    { id: randomUUID(), kind: 'photo', name: 'rotated.heic', expected: 'ready' },
  ] as const;
  const originals = new Map<string, Buffer>();
  const input = (index: number) => join(directory, 'uploads', fixtures[index].id);

  try {
    {
      using database = openDatabase(directory);
      const submission = randomUUID();
      const now = new Date().toISOString();
      database.prepare('INSERT INTO submissions (id, created_at) VALUES (?, ?)').run(submission, now);
      const image = sharp({ create: { width: 1800, height: 900, channels: 3, background: '#b9d9f3' } });
      await image.clone().withMetadata({ orientation: 6 }).jpeg().toFile(input(0));
      await image.clone().png().toFile(input(1));
      await image.clone().webp().toFile(input(2));
      copyFileSync('tests/fixtures/synthetic.heic', input(3));
      const ffmpeg = (args: string[]) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { timeout: 15_000 });
      ffmpeg([
        '-f', 'lavfi', '-i', 'color=c=blue:s=1440x810:r=8', '-f', 'lavfi', '-i', 'anullsrc',
        '-t', '1', '-metadata', 'title=Private title', '-c:v', 'libx264', '-threads', '2',
        '-c:a', 'aac', '-f', 'mov', input(4),
      ]);
      ffmpeg([
        '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=1', '-t', '61',
        '-c:v', 'libx264', '-threads', '1', '-f', 'mp4', input(5),
      ]);
      writeFileSync(input(6), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));

      copyFileSync('tests/fixtures/rotated.heic', input(7));
      for (const [index, fixture] of fixtures.entries()) {
        const original = readFileSync(input(index));
        originals.set(fixture.id, original);
        database.prepare(`
          INSERT INTO media (id, submission_id, kind, size_bytes, original_name, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(fixture.id, submission, fixture.kind, original.byteLength, fixture.name, now);
        database.prepare(`
          INSERT INTO jobs (id, kind, media_id, status, next_attempt_at) VALUES (?, 'preview', ?, ?, ?)
        `).run(fixture.id, fixture.id, index === 0 ? 'running' : 'pending', now);
      }
    }

    using database = openDatabase(directory);
    const stop = startPreviewWorker(database, config);
    try {
      await vi.waitFor(() => {
        for (const fixture of fixtures) {
          expect(database.prepare('SELECT processing_status FROM media WHERE id = ?').get(fixture.id))
            .toMatchObject({ processing_status: fixture.expected });
        }
      }, { timeout: 25_000, interval: 100 });

      const rotated = await sharp(join(directory, 'previews', `${fixtures[0].id}.webp`)).metadata();
      expect(rotated).toMatchObject({ width: 800, height: 1600 });
      expect(rotated.exif).toBeUndefined();
      const thumb = await sharp(join(directory, 'previews', `${fixtures[0].id}-thumb.webp`)).metadata();
      expect(thumb).toMatchObject({ width: 240, height: 480 });

      for (const fixture of fixtures.slice(1, 4)) {
        const preview = await sharp(join(directory, 'previews', `${fixture.id}.webp`)).metadata();
        expect(preview.format).toBe('webp');
        expect(preview.width).toBeLessThanOrEqual(1600);
      }

      // Same encoded pixels as synthetic.heic, with a 90° counterclockwise irot property.
      // The gold patch must end up below the blue center, even after WebP compression.
      for (const suffix of ['.webp', '-thumb.webp']) {
        const output = sharp(join(directory, 'previews', fixtures[7].id + suffix));
        const { data, info } = await output.removeAlpha().raw().toBuffer({ resolveWithObject: true });
        expect(info).toMatchObject({ width: 64, height: 96, channels: 3 });
        const blue = (y: number) => data[(y * info.width + 24) * 3 + 2];
        expect(blue(63)).toBeLessThan(80);
        expect(blue(32)).toBeGreaterThan(200);
      }

      const videoPath = join(directory, 'previews', `${fixtures[4].id}.mp4`);
      const probe = JSON.parse(execFileSync('ffprobe', [
        '-v', 'error', '-show_entries', 'stream=codec_name,width,height:format_tags=title', '-of', 'json', videoPath,
      ], { encoding: 'utf8' }));
      expect(probe.streams).toEqual([{ codec_name: 'h264', width: 1280, height: 720 }, { codec_name: 'aac' }]);
      expect(probe.format.tags?.title).toBeUndefined();
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', videoPath, '-f', 'null', '-']);

      for (const [index, fixture] of fixtures.entries()) {
        expect(readFileSync(input(index))).toEqual(originals.get(fixture.id));
      }
    } finally {
      await stop();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 35_000);
