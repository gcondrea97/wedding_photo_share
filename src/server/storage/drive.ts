import { Readable } from 'node:stream';
import { guestbook, report } from '../services/transfer.ts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { drive, type drive_v3 } from '@googleapis/drive';
import { OAuth2Client } from 'google-auth-library';
import type { AppConfig } from '../services/event.ts';
import { originalFiles } from './local.ts';

const folderType = 'application/vnd.google-apps.folder';
const fields = 'id,parents,trashed,ownedByMe,shared,mimeType,size,md5Checksum,sha256Checksum';
type File = drive_v3.Schema$File;
type Original = { id: string; kind: 'photo' | 'video'; size_bytes: number; drive_file_id: string | null };

export function googleAuth(config: AppConfig, refreshToken: string) {
  const auth = new OAuth2Client({ clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET });
  auth.setCredentials({ refresh_token: refreshToken });
  return auth;
}

export function driveClient(config: AppConfig, refreshToken: string) {
  return drive({ version: 'v3', auth: googleAuth(config, refreshToken), retry: false });
}

export function createDriveStorage(db: DatabaseSync, config: AppConfig, client: drive_v3.Drive, signal: AbortSignal) {
  const storage = originalFiles(config.DATA_DIRECTORY);
  const options = { signal, timeout: 30_000, retry: false };

  async function reserve() {
    const { data } = await client.files.generateIds({ count: 1, space: 'drive' }, options);
    if (!data.ids?.[0]) throw new Error('No Drive ID');
    return data.ids[0];
  }

  async function lookup(fileId: string) {
    try {
      return (await client.files.get({ fileId, fields }, options)).data;
    } catch (error) {
      if (Number((error as { code?: number }).code) === 404) return undefined;
      throw error;
    }
  }

  function checkPrivate(file: File | undefined, id: string, parent?: string): asserts file is File {
    if (!file || file.id !== id || file.trashed || !file.ownedByMe || file.shared ||
        (parent && !file.parents?.includes(parent))) throw new Error('Unexpected Drive destination');
  }

  async function folder(name: string, parent?: string, configuredId?: string) {
    const row = db.prepare('SELECT drive_id, confirmed FROM drive_folders WHERE name = ?').get(name);
    if (row && configuredId && row.drive_id !== configuredId) throw new Error('Destination changed');
    const id = row ? String(row.drive_id) : configuredId ?? await reserve();
    if (!row) db.prepare('INSERT INTO drive_folders(name, drive_id) VALUES (?, ?)').run(name, id);
    let file = row || configuredId ? await lookup(id) : undefined;
    if (!file && !configuredId && !row?.confirmed) {
      file = (await client.files.create({
        requestBody: { id, name, mimeType: folderType, parents: parent ? [parent] : undefined }, fields,
      }, options)).data;
    }
    checkPrivate(file, id, parent);
    if (file.mimeType !== folderType) throw new Error('Expected folder');
    db.prepare('UPDATE drive_folders SET confirmed = 1 WHERE name = ?').run(name);
    return id;
  }

  const manual = Boolean(config.ADMIN_PASSWORD_HASH);
  const rootFolder = () => folder(manual ? 'Nunta ' + (config.COUPLE_NAMES || 'noastră') : 'Wedding Memories',
    undefined, config.GOOGLE_DRIVE_FOLDER_ID);

  async function uploadReports() {
    const root = await rootFolder();
    for (const [directory, name, text] of [
      ['Guestbook', 'mesaje.csv', guestbook(db)],
      ['Rapoarte', 'transfer.csv', report(db)],
    ]) {
      const parent = await folder(directory, root);
      const row = db.prepare('SELECT drive_id FROM drive_reports WHERE name=?').get(name);
      const id = row ? String(row.drive_id) : await reserve();
      if (!row) db.prepare('INSERT INTO drive_reports VALUES(?,?)').run(name, id);
      const existing = row && await lookup(id);
      const media = { mimeType: 'text/csv', body: Readable.from([Buffer.from(text)]) };
      if (existing) checkPrivate(existing, id, parent);
      const file = existing
        ? (await client.files.update({ fileId: id, media, fields }, options)).data
        : (await client.files.create({ requestBody: { id, name, parents: [parent], mimeType: 'text/csv' }, media, fields }, options)).data;
      checkPrivate(file, id, parent);
      if (file.md5Checksum !== createHash('md5').update(text).digest('hex')) throw new Error('CSV verification failed');
    }
  }

  async function prepare() {
    const root = await rootFolder();
    return { photo: await folder(manual ? 'Fotografii' : 'Photos', root), video: await folder(manual ? 'Videoclipuri' : 'Videos', root) };
  }

  async function archive(original: Original) {
    const path = storage.originalPath(original.id);
    if ((await stat(path)).size !== original.size_bytes) throw new Error('Local size mismatch');
    const mimeType = await storage.readFormat(original.id);
    if (!mimeType) throw new Error('Unknown file type');
    const parent = (await prepare())[original.kind];
    // Persist the Google-issued ID before sending bytes. A lost response can
    // then be recovered with files.get instead of creating a second copy.
    const id = original.drive_file_id ?? await reserve();
    if (!original.drive_file_id) db.prepare('UPDATE media SET drive_file_id = ? WHERE id = ?').run(id, original.id);
    let file = original.drive_file_id ? await lookup(id) : undefined;
    if (!file) {
      const ext = mimeType === 'video/quicktime' ? 'mov' : mimeType.split('/')[1];
      const body = createReadStream(path, { signal });
      try {
        file = (await client.files.create({
          requestBody: { id, name: original.id + '.' + ext, parents: [parent], mimeType },
          media: { mimeType, body }, fields,
        }, { ...options, timeout: 600_000 })).data;
      } finally {
        body.destroy();
      }
    }
    checkPrivate(file, id, parent);
    if (Number(file.size) !== original.size_bytes) throw new Error('Drive size mismatch');
    const checksum = file.sha256Checksum || file.md5Checksum;
    if (manual && !checksum) throw new Error('Drive checksum unavailable');
    if (checksum) {
      const hash = createHash(file.sha256Checksum ? 'sha256' : 'md5');
      for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
      if (hash.digest('hex') !== checksum.toLowerCase()) throw new Error('Drive checksum mismatch');
    }
  }

  return { prepare, archive, uploadReports };
}
