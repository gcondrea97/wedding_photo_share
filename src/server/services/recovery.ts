import { stat, rm } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { detectMediaKind } from '../../shared/media.ts';
import { createLocalStorage } from '../storage/local.ts';
import { queueArchive } from '../workers/archive-worker.ts';
import type { AppConfig } from './event.ts';

export type UploadSlot = {
  id: string;
  submission_id: string;
  guest_session_id: string;
  expected_size_bytes: number;
  expires_at: string;
  original_name: string;
  kind: 'photo' | 'video';
  status: 'pending' | 'received' | 'rejected';
};

export function manageUploads(database: DatabaseSync, config: AppConfig, clock = () => new Date()) {
  const storage = createLocalStorage(config.DATA_DIRECTORY);
  const slotById = database.prepare('SELECT * FROM upload_sessions WHERE id = ?');
  const getSlot = (id: string) => slotById.get(id) as UploadSlot | undefined;
  const recovering = new Set<string>();
  const active = new Set<string>();
  const finalizations = new Map<string, Promise<string>>();

  function finish(slot: UploadSlot) {
    const existing = finalizations.get(slot.id);
    if (existing) return existing;
    const completion = (async () => {
      const current = getSlot(slot.id);
      if (current?.status !== 'pending') return current?.status ?? 'rejected';
      const format = await storage.readFormat(slot.id);
      if (!format || detectMediaKind(format) !== slot.kind) {
        database.prepare("UPDATE upload_sessions SET status = 'rejected' WHERE id = ?").run(slot.id);
        await storage.uploads.remove(slot.id);
        return 'rejected';
      }
      // Use the slot ID as the media ID so recovery cannot register two copies.
      database.exec('BEGIN');
      try {
        database.prepare(`
          INSERT INTO media (id, submission_id, original_name, kind, size_bytes, created_at)
          VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
        `).run(slot.id, slot.submission_id, slot.original_name, slot.kind, slot.expected_size_bytes, clock().toISOString());
        database.prepare(`
          INSERT INTO jobs (id, kind, media_id, next_attempt_at) VALUES (?, 'preview', ?, ?)
          ON CONFLICT DO NOTHING
        `).run(slot.id, slot.id, clock().toISOString());
        if (config.STORAGE_PROVIDER === 'google') queueArchive(database, slot.id);
        database.prepare("UPDATE upload_sessions SET status = 'received' WHERE id = ?").run(slot.id);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
      return 'received';
    })().finally(() => finalizations.delete(slot.id));
    finalizations.set(slot.id, completion);
    return completion;
  }

  async function sweep() {
    const rows = database.prepare(`SELECT * FROM upload_sessions WHERE status='pending' AND cleaned=0`).all() as UploadSlot[];
    for (const row of rows) {
      if (active.has(row.id) || finalizations.has(row.id)) continue;
      recovering.add(row.id);
      const path = storage.originalPath(row.id);
      try {
        const file = await stat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return undefined;
        });
        // A status request can independently finalize this upload while stat is pending.
        const current = getSlot(row.id);
        if (!current || current.status !== 'pending' || active.has(row.id) || finalizations.has(row.id)) continue;
        if (file && file.size >= row.expected_size_bytes) {
          if (file.size === row.expected_size_bytes) await finish(current);
          continue;
        }
        if (current.expires_at > clock().toISOString()) continue;
        if (database.prepare('SELECT 1 FROM media WHERE id=?').get(row.id)) continue;
        await rm(path, { force: true });
        await rm(path + '.json', { force: true });
        database.prepare("UPDATE upload_sessions SET cleaned=1 WHERE id=? AND status='pending'").run(row.id);
      } catch {
        console.error('Upload recovery deferred. The next sweep will retry.');
      } finally {
        recovering.delete(row.id);
      }
    }
  }

  return { storage, active, recovering, getSlot, finish, sweep };
}

export function startRecovery(manager: ReturnType<typeof manageUploads>) {
  let running: Promise<void> | undefined;
  function tick() {
    if (!running) running = manager.sweep()
      .catch(() => console.error('Upload recovery could not read the queue.'))
      .finally(() => { running = undefined; });
  }
  tick();
  const timer = setInterval(tick, 5 * 60_000);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
