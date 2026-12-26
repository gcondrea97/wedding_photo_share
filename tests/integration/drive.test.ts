import { beginTransfer, transferStatus } from '../../src/server/services/transfer.ts';
import { passwordHash } from '../../src/server/services/password.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type { drive_v3 } from '@googleapis/drive';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import { createDriveStorage } from '../../src/server/storage/drive.ts';
import { archiveNext, recoverArchives, removeArchivedOriginal } from '../../src/server/workers/archive-worker.ts';

import { verifyDrive } from '../verify-drive.ts';

type File = drive_v3.Schema$File;
function fakeDrive(loseFirst = true) {
  const contents = new Map<string, Buffer>();
  const files = new Map<string, File>();
  const sent: Buffer[] = [];
  const client = {
    files: {
      async generateIds() { return { data: { ids: [randomUUID()] } }; },
      async list({ q }: { q: string }) {
        const [parent, prefix] = [...q.matchAll(/'([^']+)'/g)].map(match => match[1]);
        return { data: { files: [...files.values()].filter(file =>
          file.parents?.includes(parent) && file.name?.startsWith(prefix)) } };
      },
      async get({ fileId, alt }: { fileId: string; alt?: string }) {
        if (alt === 'media') return { data: contents.get(fileId) };
        if (!files.has(fileId)) throw Object.assign(new Error(), { code: 404 });
        return { data: files.get(fileId) };
      },
      async update({ fileId, media }: { fileId: string; media: { body: Readable } }) {
        const file = files.get(fileId)!;
        const bytes = await buffer(media.body);
        file.md5Checksum = createHash('md5').update(bytes).digest('hex');
        contents.set(fileId, bytes);
        return { data: file };
      },
      async create({ requestBody, media }: { requestBody: File; media?: { body: Readable } }) {
        const file: File = { ...requestBody, ownedByMe: true, shared: false, trashed: false };
        if (files.has(file.id!)) throw new Error('Already exists');
        if (media) {
          const bytes = await buffer(media.body);
          sent.push(bytes);
          contents.set(file.id!, bytes);
          file.size = String(bytes.length);
          file.md5Checksum = createHash('md5').update(bytes).digest('hex');
        }
        files.set(file.id!, file);
        if (media && loseFirst && sent.length === 1) throw new Error('Lost response');
        return { data: file };
      },
    },
  } as unknown as drive_v3.Drive;
  return { client, files, sent };
}

test('lost Drive response, restart, bad remote metadata and recovery preserve exact originals', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wedding-archive-'));
  const config = loadConfig({ DATA_DIRECTORY: dir });
  const { files, client, sent } = fakeDrive();
  const id = randomUUID();
  const path = join(dir, 'uploads', id);
  const bytes = await sharp({ create: { width: 10, height: 8, channels: 3, background: 'blue' } }).png().toBuffer();
  const now = Date.now() + 60_000;
  try {
    {
      using db = openDatabase(dir);
      db.prepare('INSERT INTO submissions(id, created_at) VALUES (?,?)').run(id, new Date().toISOString());
      db.prepare(`INSERT INTO media(id, submission_id, kind, size_bytes, original_name, created_at)
        VALUES (?, ?, 'photo', ?, 'photo.jpg', ?)`).run(id, id, bytes.length, new Date().toISOString());
      writeFileSync(path, bytes);
      writeFileSync(path + '.json', '{}');
      recoverArchives(db);
      const storage = createDriveStorage(db, config, client, new AbortController().signal);
      await archiveNext(db, storage, now);
      expect(sent).toEqual([bytes]);
      expect(db.prepare("SELECT attempts, status FROM jobs WHERE kind='archive'").get())
        .toMatchObject({ attempts: 1, status: 'pending' });
      expect(await archiveNext(db, storage, now + 4999)).toBe(false);
      expect(existsSync(path)).toBe(true);
      db.exec("UPDATE jobs SET status='running' WHERE kind='archive'");
    }
    using db = openDatabase(dir);
    recoverArchives(db);
    const storage = createDriveStorage(db, config, client, new AbortController().signal);
    const remote = [...files.values()].find(file => file.name === id + '.png')!;
    const photos = [...files.values()].find(file => file.name === 'Photos')!;
    expect(remote.parents).toEqual([photos.id]);
    expect(files.size).toBe(4);
    const valid = { ...remote };
    let time = now;
    for (const bad of [{ size: '1' }, { md5Checksum: 'bad' }, { shared: true }, { parents: ['elsewhere'] }]) {
      Object.assign(remote, valid, bad);
      time += 120_000;
      expect(await archiveNext(db, storage, time)).toBe(true);
      expect(db.prepare('SELECT archive_status FROM media').get()?.archive_status).toBe('pending');
      expect(existsSync(path)).toBe(true);
    }
    Object.assign(remote, valid);
    await archiveNext(db, storage, time + 300_000);
    expect(sent).toHaveLength(1);
    expect(db.prepare('SELECT archive_status FROM media').get()?.archive_status).toBe('archived');
    expect(await removeArchivedOriginal(db, config)).toBe(false);
    expect(existsSync(path)).toBe(true);
    db.exec("UPDATE media SET processing_status='ready'");
    expect(await removeArchivedOriginal(db, config)).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(path + '.json')).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('refuses inaccessible or shared configured folders without silently archiving elsewhere', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wedding-folder-'));
  try {
    using db = openDatabase(dir);
    const config = loadConfig({ DATA_DIRECTORY: dir, GOOGLE_DRIVE_FOLDER_ID: 'private' });
    const { client, files } = fakeDrive();
    const storage = createDriveStorage(db, config, client, new AbortController().signal);
    await expect(storage.prepare()).rejects.toThrow();
    expect(files.size).toBe(0);
    files.set('private', { id: 'private', ownedByMe: true, shared: true, mimeType: 'application/vnd.google-apps.folder' });
    await expect(storage.prepare()).rejects.toThrow();
    expect(files.size).toBe(1);
    files.get('private')!.shared = false;
    const folders = await storage.prepare();
    expect(files.get(folders.video)?.parents).toEqual(['private']);
    expect(files.get(folders.photo)?.parents).toEqual(['private']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Drive rehearsal checks both downloaded samples and retries the clip without duplicating it', async () => {
  const { files, client, sent } = fakeDrive(false);
  const folders = ['Wedding Memories', 'Photos', 'Videos'].map(name => ({ name, drive_id: randomUUID() }));
  for (const { name, drive_id } of folders) {
    files.set(drive_id, { name, id: drive_id, mimeType: 'application/vnd.google-apps.folder',
      ownedByMe: true, shared: false, parents: [folders[0].drive_id] });
  }
  await verifyDrive(loadConfig({}), client, folders);
  expect(sent).toHaveLength(2);
  expect(files.size).toBe(5);
  expect([...files.values()].map(file => file.mimeType)).toContain('video/mp4');
});

test('manual transfers retain originals, verify checksums and update CSV reports without duplicating files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wedding-manual-'));
  try {
    using db = openDatabase(dir);
    const config = loadConfig({ DATA_DIRECTORY:dir, ADMIN_PASSWORD_HASH:await passwordHash('example for test') });
    const { client, files } = fakeDrive(false);
    const storage = createDriveStorage(db,config,client,new AbortController().signal);
    const id = randomUUID();
    const path = join(dir,'uploads',id);
    const bytes = await sharp({create:{width:10,height:10,channels:3,background:'white'}}).png().toBuffer();
    writeFileSync(path,bytes);
    db.exec("INSERT INTO submissions(id,created_at,message) VALUES('s','today','test')");
    db.prepare(`INSERT INTO media(id,submission_id,kind,size_bytes,original_name,created_at,processing_status)
      VALUES(?,'s','photo',?,'test.png','today','ready')`).run(id,bytes.length);
    expect(beginTransfer(db,'start',bytes.length)).toBe(204);
    await archiveNext(db,storage,Date.now(),true);
    expect(transferStatus(db,dir)).toMatchObject({done:1,copied:bytes.length});
    await storage.uploadReports();
    expect([...files.values()].map(f=>f.name)).toContain('mesaje.csv');
    const remote = [...files.values()].find(f=>f.name===id+'.png')!;
    const expected = remote.md5Checksum;
    remote.md5Checksum = null;
    db.exec("UPDATE transfer SET state='complete'");
    expect(beginTransfer(db,'verify',0)).toBe(204);
    await archiveNext(db,storage,Date.now(),true);
    expect(transferStatus(db,dir)).toMatchObject({ retries: 1 });
    remote.md5Checksum = expected;
    await archiveNext(db,storage,Date.now()+10000,true);
    await storage.uploadReports();
    expect(transferStatus(db,dir)).toMatchObject({ done: 1 });
    expect(files.size).toBe(8);
    expect(db.prepare("SELECT 1 FROM jobs WHERE kind='sheet'").get()).toBeUndefined();
    expect(existsSync(path)).toBe(true);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
