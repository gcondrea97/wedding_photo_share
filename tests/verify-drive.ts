import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { drive_v3 } from '@googleapis/drive';
import sharp from 'sharp';
import { loadConfig } from '../src/server/config/environment.ts';
import { openDatabase } from '../src/server/database/index.ts';
import type { AppConfig } from '../src/server/services/event.ts';
import { readToken } from '../src/server/storage/credentials.ts';
import { createDriveStorage, driveClient } from '../src/server/storage/drive.ts';
import { archiveNext, queueArchive } from '../src/server/workers/archive-worker.ts';

type Folder = { name: string; drive_id: string };

export async function verifyDrive(config: AppConfig, client: drive_v3.Drive, folders: Folder[]) {
  const directory = mkdtempSync(join(tmpdir(), 'drive-check-'));
  try {
    using db = openDatabase(directory);
    for (const { name, drive_id } of folders) {
      db.prepare('INSERT INTO drive_folders(name, drive_id, confirmed) VALUES (?, ?, 1)').run(name, drive_id);
    }
    const storage = createDriveStorage(db, { ...config, DATA_DIRECTORY: directory }, client, new AbortController().signal);
    const parents = await storage.prepare();
    const samples = {
      photo: await sharp({ create: { width: 64, height: 64, channels: 3, background: '#b9ddff' } }).png().toBuffer(),
      video: execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=96x64:r=8',
        '-t', '1', '-c:v', 'libx264', '-threads', '1', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
      { timeout: 15_000 }),
    };
    for (const kind of ['photo', 'video'] as const) {
      const id = randomUUID();
      const bytes = samples[kind];
      const time = new Date().toISOString();
      writeFileSync(join(directory, 'uploads', id), bytes);
      db.prepare('INSERT INTO submissions(id, created_at) VALUES (?, ?)').run(id, time);
      db.prepare(`INSERT INTO media(id, submission_id, kind, size_bytes, original_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(id, id, kind, bytes.length, 'drive-check', time);
      queueArchive(db, id);
      if (kind === 'video') {
        // Simulate losing the successful result before SQLite can record it.
        let simulated = false;
        await archiveNext(db, { ...storage, archive: async original => {
          await storage.archive(original);
          simulated = true;
          throw new Error('Simulated lost confirmation');
        } });
        if (!simulated) throw new Error('Initial transfer failed before the retry check');
      }
      await archiveNext(db, storage, Date.now() + 60_000);
      const row = db.prepare('SELECT drive_file_id, archive_status FROM media WHERE id=?').get(id);
      if (row?.archive_status !== 'archived') throw new Error('Archive incomplete');
      const fileId = String(row.drive_file_id);
      const result = await client.files.list({
        q: `'${parents[kind]}' in parents and trashed = false and name contains '${id}'`,
        fields: 'files(id),nextPageToken,incompleteSearch',
      }, { timeout: 30_000 });
      const { files, nextPageToken, incompleteSearch } = result.data;
      if (nextPageToken || incompleteSearch || files?.length !== 1 || files[0].id !== fileId) {
        throw new Error('Expected exactly one copy in the intended folder');
      }
      const copy = await client.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer', timeout: 30_000 });
      if (!bytes.equals(Buffer.from(copy.data as ArrayBuffer))) throw new Error('Download mismatch');
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main() {
  const config = loadConfig();
  if (config.STORAGE_PROVIDER !== 'google') {
    console.error('Configure Google storage and connect Drive at /admin before running this check.');
    process.exitCode = 1;
    return;
  }
  using db = new DatabaseSync(join(config.DATA_DIRECTORY, 'wedding.sqlite'), { readOnly: true });
  const row = db.prepare('SELECT encrypted_refresh_token FROM google_credentials WHERE id=1').get();
  const folders = db.prepare('SELECT name, drive_id FROM drive_folders WHERE confirmed=1').all() as Folder[];
  if (!row || !['Wedding Memories', 'Photos', 'Videos'].every(name => folders.some(folder => folder.name === name))) {
    console.error('Connect Drive at /admin and wait for all three private folders to be confirmed.');
    process.exitCode = 1;
    return;
  }
  const token = readToken(config, row.encrypted_refresh_token as Uint8Array);
  await verifyDrive(config, driveClient(config, token), folders);
  console.log('Verified both downloads and one copy per file after retry. The two samples remain in Drive.');
}

if (import.meta.main) {
  main().catch(() => {
    console.error('Drive verification failed. Check configuration, folder privacy, quota and connectivity.');
    process.exitCode = 1;
  });
}
