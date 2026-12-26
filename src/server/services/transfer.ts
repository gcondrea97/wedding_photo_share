import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { freeDisk } from './capacity.ts';

function csv(rows: ReturnType<ReturnType<DatabaseSync['prepare']>['all']>, headings: string[]) {
  const values = rows.map(row => Object.values(row).map(value => {
    const text = String(value ?? '');
    return '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
  }).join(','));
  return '\uFEFF' + [headings.join(','), ...values].join('\r\n') + '\r\n';
}

export function guestbook(db: DatabaseSync) {
  return csv(db.prepare(`SELECT created_at,guest_name,message,id FROM submissions
    WHERE message IS NOT NULL OR guest_name IS NOT NULL ORDER BY created_at,id`).all(),
  ['Data UTC','Invitat','Mesaj','Trimitere']);
}

export function report(db: DatabaseSync) {
  return csv(db.prepare(`SELECT m.submission_id,m.original_name,m.size_bytes,m.drive_file_id,m.archive_status
    FROM media m JOIN jobs j ON m.id=j.media_id AND j.kind='archive' ORDER BY m.id`).all(),
  ['Trimitere','Nume original','Octeți','ID Drive','Stare']);
}

export function transferStatus(db: DatabaseSync, directory: string) {
  let lastBackup = 0;
  try { lastBackup = Number(readFileSync(join(directory, 'backup.status'), 'utf8')) || 0; }
  catch { /* No successful backup yet. */ }
  return {
    ...db.prepare('SELECT state,reason FROM transfer WHERE id=1').get(),
    ...db.prepare(`SELECT count(*) files,coalesce(sum(size_bytes),0) bytes,
      count(*) FILTER(WHERE j.status='completed') done,
      coalesce(sum(size_bytes) FILTER(WHERE j.status='completed'),0) copied,
      count(*) FILTER(WHERE j.status='running') active,
      count(*) FILTER(WHERE j.status='pending' AND attempts>0) retries,
      count(*) FILTER(WHERE j.id IS NULL) waiting
      FROM media m LEFT JOIN jobs j ON j.media_id=m.id AND j.kind='archive' WHERE original_removed=0`).get(),
    remaining: freeDisk(directory), lastBackup,
  };
}

// A run includes only originals that were complete at the quota check.
export function beginTransfer(db: DatabaseSync, action: 'start'|'verify'|'resume', capacity: number) {
  const state = db.prepare('SELECT state FROM transfer').get()?.state;
  if (state === 'running' || db.prepare("SELECT 1 FROM jobs WHERE kind='archive' AND status='running'").get()) return 409;
  if ((action === 'resume') !== (state === 'paused' || state === 'error')) return 409;
  const bytes = db.prepare(`SELECT coalesce(sum(size_bytes),0) bytes FROM media
    WHERE original_removed=0 AND archive_status!='archived'` +
    (action === 'resume' ? " AND id IN (SELECT media_id FROM jobs WHERE kind='archive')" : '')).get();
  if (Number(bytes?.bytes) > capacity) return 507;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (action !== 'resume') db.exec(`INSERT OR IGNORE INTO jobs(id,kind,media_id,next_attempt_at)
      SELECT lower(hex(randomblob(16))),'archive',id,'' FROM media WHERE original_removed=0`);
    db.exec(`UPDATE jobs SET status='pending',next_attempt_at='',attempts=0,last_error=NULL
      WHERE kind='archive' AND media_id IN (SELECT id FROM media WHERE original_removed=0)
      ${action === 'verify' ? '' : "AND status!='completed'"};
      UPDATE transfer SET state='running',reason=NULL;
      COMMIT`);
    return 204;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
