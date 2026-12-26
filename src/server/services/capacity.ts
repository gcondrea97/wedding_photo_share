import { statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { readToken } from '../storage/credentials.ts';
import { driveClient } from '../storage/drive.ts';
import type { AppConfig } from './event.ts';

const diskReserve = 256 * 1024 ** 2;

export function freeDisk(directory: string) {
  const { bavail, bsize } = statfsSync(directory);
  return Math.max(0, bavail * bsize - diskReserve);
}

export async function driveSpace(db: DatabaseSync, config: AppConfig) {
  const row = db.prepare('SELECT encrypted_refresh_token FROM google_credentials WHERE id=1').get();
  if (!row) throw new Error('Drive is not connected');
  const client = driveClient(config, readToken(config, row.encrypted_refresh_token as Uint8Array));
  const { data } = await client.about.get({ fields: 'storageQuota' }, { timeout: 10_000 });
  const quota = data.storageQuota;
  if (!quota || quota.usage == null) throw new Error('Unavailable quota');
  if (quota.limit == null) return Infinity;
  const remaining = Number(quota.limit) - Number(quota.usage);
  if (!Number.isFinite(remaining)) throw new Error('Invalid quota');
  return Math.max(0, remaining);
}

// Run synchronously immediately before reserving slots on the single server.
export function fits(db: DatabaseSync, bytes: number, disk: number, drive: number, now: Date) {
  const slots = db.prepare(`SELECT coalesce(sum(expected_size_bytes),0) bytes
    FROM upload_sessions WHERE status='pending' AND expires_at>?`).get(now.toISOString());
  const reserved = Number(slots?.bytes) + bytes;
  if (reserved > disk) return false;
  if (drive === Infinity) return true;
  const waiting = db.prepare("SELECT coalesce(sum(size_bytes),0) bytes FROM media WHERE archive_status!='archived'").get();
  return reserved + Number(waiting?.bytes) <= drive;
}
