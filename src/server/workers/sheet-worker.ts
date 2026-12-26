import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { sheets } from '@googleapis/sheets';
import type { AppConfig } from '../services/event.ts';
import { driveClient, googleAuth } from '../storage/drive.ts';
import { readToken } from '../storage/credentials.ts';
import { createGuestbook } from '../storage/sheets.ts';

export function queueSheet(db: DatabaseSync, submission: string) {
  db.prepare(`INSERT INTO jobs(id,kind,submission_id,next_attempt_at) VALUES (?,'sheet',?,?)
    ON CONFLICT(submission_id) WHERE kind='sheet' DO UPDATE SET status='pending',
      attempts=0, next_attempt_at=excluded.next_attempt_at, last_error=NULL`)
    .run(randomUUID(), submission, new Date().toISOString());
}

export async function syncNext(db: DatabaseSync, sync: (id: string) => Promise<void>, now = Date.now()) {
  const job = db.prepare(`UPDATE jobs SET status='running' WHERE id=(
    SELECT id FROM jobs WHERE kind='sheet' AND status='pending' AND next_attempt_at<=?
    ORDER BY next_attempt_at LIMIT 1) RETURNING id, submission_id, attempts`).get(new Date(now).toISOString());
  if (!job) return;
  // An archive completing during the network call has already requeued this row.
  try {
    await sync(String(job.submission_id));
    db.prepare("UPDATE jobs SET status='completed', last_error=NULL WHERE id=? AND status='running'").run(job.id);
  } catch {
    const delay = Math.min(3600, 5 * 2 ** Number(job.attempts)) * 1000;
    db.prepare(`UPDATE jobs SET status='pending', attempts=attempts+1, next_attempt_at=?,
      last_error='Guestbook sync failed' WHERE id=? AND status='running'`)
      .run(new Date(Math.max(now, Date.now()) + delay).toISOString(), job.id);
  }
}

export function startSheetWorker(db: DatabaseSync, config: AppConfig) {
  if (config.STORAGE_PROVIDER !== 'google') return;
  db.exec("UPDATE jobs SET status='pending' WHERE kind='sheet' AND status='running'");
  for (const row of db.prepare(`SELECT id FROM submissions WHERE NOT EXISTS
    (SELECT 1 FROM jobs WHERE kind='sheet' AND submission_id=submissions.id)`).all()) queueSheet(db, String(row.id));
  const controller = new AbortController();
  let active: Promise<void> | undefined;
  let sync: ReturnType<typeof createGuestbook> | undefined;
  let version: string | undefined;

  async function run() {
    const auth = db.prepare('SELECT encrypted_refresh_token, updated_at FROM google_credentials WHERE id=1').get();
    if (!auth) return;
    if (!sync || version !== auth.updated_at) {
      const token = readToken(config, auth.encrypted_refresh_token as Uint8Array);
      sync = createGuestbook(db, driveClient(config, token),
        sheets({ version: 'v4', auth: googleAuth(config, token), retry: false }), config.GOOGLE_SHEET_ID, controller.signal);
      version = String(auth.updated_at);
    }
    await syncNext(db, sync);
  }

  const timer = setInterval(() => {
    if (!active) active = run().catch(() => console.error('Guestbook worker unavailable.'))
      .finally(() => { active = undefined; });
  }, 1500);
  return async () => {
    clearInterval(timer);
    controller.abort();
    await active;
  };
}
