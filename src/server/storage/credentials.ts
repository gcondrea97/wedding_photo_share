import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../services/event.ts';

export const driveScope = 'https://www.googleapis.com/auth/drive.file';

function key(config: AppConfig) {
  if (!config.TOKEN_ENCRYPTION_KEY) throw new Error('Missing encryption key');
  return Buffer.from(config.TOKEN_ENCRYPTION_KEY, 'base64');
}

export function storeToken(db: DatabaseSync, config: AppConfig, token: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(config), nonce);
  cipher.setAAD(Buffer.from(config.ADMIN_EMAILS[0]));
  const encrypted = Buffer.concat([nonce, cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  db.prepare(`INSERT INTO google_credentials (id, encrypted_refresh_token, updated_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET encrypted_refresh_token=excluded.encrypted_refresh_token, updated_at=excluded.updated_at`)
    .run(encrypted, new Date().toISOString());
}

export function readToken(config: AppConfig, encrypted: Uint8Array) {
  const decipher = createDecipheriv('aes-256-gcm', key(config), encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(config.ADMIN_EMAILS[0]));
  decipher.setAuthTag(encrypted.subarray(-16));
  return Buffer.concat([decipher.update(encrypted.subarray(12, -16)), decipher.final()]).toString('utf8');
}
