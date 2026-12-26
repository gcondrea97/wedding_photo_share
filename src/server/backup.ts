import { backup, DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, link, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

async function hash(path: string) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

// Copy the SQLite snapshot first. Finalized uploads and previews have immutable names.
export async function snapshot(directory: string, disk: string) {
  const id = new Date().toISOString().replaceAll(':', '-');
  const work = join(disk, '.' + id);
  const marker = join(directory, 'backup.status');
  try {
    if ((await stat(directory)).dev === (await stat(disk)).dev) throw new Error('Separate disk required');
    const previous = await readFile(join(disk, 'latest'), 'utf8').catch(() => '');
    const hashes = new Map<string,string>();
    if (previous) {
      if (!/^[\dTZ.-]+$/.test(previous)) throw new Error('Invalid snapshot ID');
      const list = await readFile(join(disk, previous, 'SHA256SUMS'), 'utf8');
      for (const line of list.trim().split('\n')) hashes.set(line.slice(66), line.slice(0,64));
    }
    await mkdir(work, { mode: 0o700 });
    for (const name of ['uploads','previews']) await mkdir(join(work,name));
    const database = join(work, 'wedding.sqlite');
    {
      using source = new DatabaseSync(join(directory, 'wedding.sqlite'), { readOnly: true });
      await backup(source, database);
    }
    const manifest: string[] = [];
    async function save(name: string, size?: number) {
      const file = join(directory, name);
      const target = join(work, name);
      const metadata = await stat(file);
      if (size !== undefined && metadata.size !== size) throw new Error('Size mismatch');
      let digest = hashes.get(name);
      const last = join(disk, previous, name);
      if (digest && (await stat(last)).size === metadata.size) {
        await link(last, target);
      } else {
        digest = await hash(file);
        await copyFile(file, target);
        if (await hash(target) !== digest) throw new Error('Checksum mismatch');
      }
      manifest.push(digest + '  ' + name);
    }
    {
      using copy = new DatabaseSync(database);
      if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('Invalid snapshot');
      // Restores require fresh logins and explicit confirmation to resume cloud writes.
      copy.exec(`DELETE FROM admin_sessions; DELETE FROM admin_login_attempts;
        UPDATE transfer SET state='paused' WHERE state='running'; PRAGMA journal_mode=DELETE;`);
      for (const row of copy.prepare('SELECT * FROM media WHERE original_removed=0').iterate()) {
        for (const value of [row.id, row.preview_path, row.thumbnail_path]) {
          if (value !== null && !/^[a-zA-Z0-9_-]+(\.[a-z0-9]+)?$/.test(String(value))) throw new Error('Invalid path');
        }
        await save('uploads/' + row.id, Number(row.size_bytes));
        if (row.preview_path) await save('previews/' + row.preview_path);
        if (row.thumbnail_path) await save('previews/' + row.thumbnail_path);
      }
    }
    manifest.push(await hash(database) + '  wedding.sqlite');
    await writeFile(join(work, 'SHA256SUMS'), manifest.join('\n') + '\n');
    await rename(work, join(disk, id));
    await writeFile(join(disk, '.next'), id);
    await rename(join(disk, '.next'), join(disk, 'latest'));
    await writeFile(marker, String(Date.now()));
    return id;
  } catch (error) {
    await rm(marker, { force: true });
    await rm(work, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  console.log(await snapshot('/data/wedding', '/backup'));
}
