import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { drive_v3 } from '@googleapis/drive';
import type { sheets_v4 } from '@googleapis/sheets';
import { test, expect } from 'vitest';
import { openDatabase } from '../../src/server/database/index.ts';
import { createGuestbook } from '../../src/server/storage/sheets.ts';
import { queueSheet, syncNext } from '../../src/server/workers/sheet-worker.ts';

test('private sheet recovers lost writes and merges later Drive links as literal text', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sheet-test-'));
  try {
    using db = openDatabase(dir);
    db.exec(`INSERT INTO drive_folders VALUES('Wedding Memories','parent',1);
      INSERT INTO submissions(id,guest_name,message,created_at) VALUES('note','=1+1','+123','today');`);
    const rows: string[][] = [];
    const file = { id: 'guestbook', ownedByMe: true, shared: false, parents: ['parent'],
      mimeType: 'application/vnd.google-apps.spreadsheet' };
    let creates = 0;
    const drive = { files: {
      get: async ({ fileId }: {fileId: string}) => ({ data: fileId === 'parent' ? { ownedByMe: true } : file }),
      list: async () => ({ data: { files: creates ? [file] : [] } }),
      create: async () => { creates++; throw new Error('Dropped response'); },
    } } as unknown as drive_v3.Drive;
    const modes: string[] = [];
    type Write = { range: string; valueInputOption: string; requestBody: { values: string[][] } };
    const sheets = { spreadsheets: { values: {
      get: async () => ({ data: { values: rows } }),
      update: async (w: Write) => {
        modes.push(w.valueInputOption);
        rows[Number(w.range.slice(1).split(':')[0]) - 1] = w.requestBody.values[0];
      },
      append: async (w: Write) => {
        modes.push(w.valueInputOption);
        rows.push(w.requestBody.values[0]);
        throw new Error('Dropped response');
      },
    } } } as unknown as sheets_v4.Sheets;
    const sync = createGuestbook(db, drive, sheets, undefined, new AbortController().signal);
    queueSheet(db, 'note');
    let now = Date.now() + 1000;
    for (let i = 0; i < 3; i++) await syncNext(db, sync, now += 60_000);
    expect(creates).toBe(1);
    expect(rows[1]).toEqual(['note', 'today', '=1+1', '+123', '']);
    expect(db.prepare('SELECT status FROM jobs').get()?.status).toBe('completed');
    db.exec(`INSERT INTO media(id,submission_id,kind,size_bytes,original_name,created_at,archive_status,drive_file_id)
      VALUES('photo','note','photo',3,'photo.jpg','today','archived','saved')`);
    queueSheet(db, 'note');
    file.shared = true;
    await syncNext(db, sync, now += 60_000);
    expect(rows[1][4]).toBe('');
    file.shared = false;
    await syncNext(db, sync, now += 60_000);
    expect(rows).toHaveLength(2);
    expect(rows[1][4]).toBe('https://drive.google.com/open?id=saved');
    expect(new Set(modes)).toEqual(new Set(['RAW']));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
