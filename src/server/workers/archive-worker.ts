import { queueSheet } from './sheet-worker.ts';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../services/event.ts';
import { readToken } from '../storage/credentials.ts';
import { createDriveStorage, driveClient } from '../storage/drive.ts';

type Archive = ReturnType<typeof createDriveStorage>;
type Job = { id: string; media_id: string; attempts: number };

export function queueArchive(db: DatabaseSync, id: string) {
  db.prepare(`INSERT INTO jobs(id, kind, media_id, next_attempt_at) VALUES (?, 'archive', ?, ?)
    ON CONFLICT DO NOTHING`).run(randomUUID(), id, new Date().toISOString());
}

export function recoverArchives(db: DatabaseSync) {
  db.exec("UPDATE jobs SET status='pending' WHERE kind='archive' AND status='running'");
  const missing = db.prepare(`SELECT id FROM media WHERE archive_status='pending'
    AND NOT EXISTS (SELECT 1 FROM jobs WHERE kind='archive' AND media_id=media.id)`).all();
  for (const row of missing) queueArchive(db, String(row.id));
}

export async function removeArchivedOriginal(db: DatabaseSync, config: AppConfig) {
  const row = db.prepare(`SELECT id FROM media WHERE archive_status='archived' AND processing_status='ready'
    AND original_removed=0 AND drive_file_id IS NOT NULL LIMIT 1`).get();
  if (!row) return false;
  const path = join(config.DATA_DIRECTORY, 'uploads', String(row.id));
  await rm(path, { force: true });
  await rm(path + '.json', { force: true });
  db.prepare('UPDATE media SET original_removed=1 WHERE id=?').run(row.id);
  return true;
}

export async function archiveNext(db: DatabaseSync, storage: Pick<Archive, 'archive'>, now = Date.now(), manual = false) {
  const job = db.prepare(`UPDATE jobs SET status='running' WHERE id=(
    SELECT id FROM jobs WHERE kind='archive' AND status='pending' AND next_attempt_at<=?
    ORDER BY next_attempt_at LIMIT 1) RETURNING id, media_id, attempts`).get(new Date(now).toISOString()) as Job | undefined;
  if (!job) return false;
  try {
    const media = db.prepare('SELECT id, kind, size_bytes, drive_file_id FROM media WHERE id=?')
      .get(job.media_id) as Parameters<Archive['archive']>[0];
    await storage.archive(media);
    db.exec('BEGIN');
    try {
      db.prepare("UPDATE media SET archive_status='archived' WHERE id=?").run(job.media_id);
      db.prepare("UPDATE jobs SET status='completed', last_error=NULL WHERE id=?").run(job.id);
      const row = db.prepare('SELECT submission_id FROM media WHERE id=?').get(job.media_id);
      if (row && !manual) queueSheet(db, String(row.submission_id));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } catch {
    // Never persist raw Google errors, which can include authorization headers.
    const delay = Math.min(3600, 5 * 2 ** job.attempts) * 1000;
    db.prepare(`UPDATE jobs SET status='pending', attempts=attempts+1, next_attempt_at=?,
      last_error='Drive transfer or verification failed' WHERE id=?`)
      .run(new Date(Math.max(now, Date.now()) + delay).toISOString(), job.id);
  }
  return true;
}

export function startArchiveWorker(db: DatabaseSync, config: AppConfig) {
  const manual = Boolean(config.ADMIN_PASSWORD_HASH);
  if (manual) {
    db.exec("UPDATE jobs SET status='pending' WHERE kind='archive' AND status='running'");
    if (!config.GOOGLE_CLIENT_ID) return;
  } else if (config.STORAGE_PROVIDER === 'google') recoverArchives(db);
  else return;
  const controller = new AbortController();
  const { signal } = controller;
  let storage: Archive | undefined;
  let version: string | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let active: Promise<void> | undefined;
  let failures = 0;

  async function tick() {
    let delay = 1000;
    try {
      if (manual && db.prepare('SELECT state FROM transfer').get()?.state !== 'running') return;
      const row = db.prepare('SELECT encrypted_refresh_token, updated_at FROM google_credentials WHERE id=1').get();
      if (!row) return;
      if (!storage || version !== row.updated_at) {
        const token = readToken(config, row.encrypted_refresh_token as Uint8Array);
        const next = createDriveStorage(db, config, driveClient(config, token), signal);
        await next.prepare();
        storage = next;
        version = String(row.updated_at);
      }
      if (manual) {
        if (db.prepare('SELECT state FROM transfer').get()?.state !== 'running') return;
        if (db.prepare("SELECT 1 FROM jobs WHERE kind='archive' AND status='pending' AND attempts>=5").get()) {
          db.exec("UPDATE transfer SET state='error',reason='file'");
        } else if (await archiveNext(db, storage, Date.now(), true)) delay = 0;
        else if (!db.prepare("SELECT 1 FROM jobs WHERE kind='archive' AND status!='completed'").get()) {
          await storage.uploadReports();
          db.exec("UPDATE transfer SET state='complete' WHERE state='running'");
        }
      } else {
        if (await archiveNext(db, storage)) delay = 0;
        if (await removeArchivedOriginal(db, config)) delay = 0;
      }
      failures = 0;
    } catch {
      if (manual && failures >= 4 && !signal.aborted) {
        db.exec("UPDATE transfer SET state='error',reason='drive' WHERE state='running'");
        failures = 0;
      }
      console.error('Drive archive worker unavailable. Retrying.');
      delay = Math.min(300, 5 * 2 ** failures++) * 1000;
    } finally {
      if (!signal.aborted) timer = setTimeout(() => { active = tick(); }, delay);
    }
  }
  active = tick();
  return async () => {
    controller.abort();
    clearTimeout(timer);
    await active;
  };
}
