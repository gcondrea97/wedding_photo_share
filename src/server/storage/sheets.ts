import type { DatabaseSync } from 'node:sqlite';
import type { drive_v3 } from '@googleapis/drive';
import type { sheets_v4 } from '@googleapis/sheets';

const mimeType = 'application/vnd.google-apps.spreadsheet';
const fields = 'id,parents,ownedByMe,trashed,shared,mimeType';
const headers = ['ID', 'Data (UTC)', 'Nume', 'Mesaj', 'Fișiere Google Drive'];

export function createGuestbook(db: DatabaseSync, drive: drive_v3.Drive, sheets: sheets_v4.Sheets,
  configuredId: string | undefined, signal: AbortSignal) {
  const options = { signal, timeout: 30_000, retry: false };

  async function destination() {
    const root = db.prepare("SELECT drive_id FROM drive_folders WHERE name='Wedding Memories' AND confirmed=1").get();
    if (!root || !/^[\w-]+$/.test(String(root.drive_id))) throw new Error('Missing wedding folder');
    const parent = String(root.drive_id);
    const folder = (await drive.files.get({ fileId: parent, fields }, options)).data;
    if (!folder.ownedByMe || folder.shared || folder.trashed) throw new Error('Folder is not private');
    const saved = db.prepare('SELECT spreadsheet_id FROM guestbook_sheet WHERE id=1').get();
    if (saved && configuredId && configuredId !== saved.spreadsheet_id) throw new Error('Spreadsheet changed');
    const fileId = saved ? String(saved.spreadsheet_id) : configuredId;
    let file: drive_v3.Schema$File;
    if (fileId) {
      file = (await drive.files.get({ fileId, fields }, options)).data;
    } else {
      // Recover a created spreadsheet even if its first response was lost.
      const result = await drive.files.list({
        q: `'${parent}' in parents and trashed=false and appProperties has { key='wedding' and value='guestbook' }`,
        fields: `files(${fields}),nextPageToken,incompleteSearch`,
      }, options);
      const { files, nextPageToken, incompleteSearch } = result.data;
      if (nextPageToken || incompleteSearch || !files || files.length > 1) throw new Error('Ambiguous spreadsheet');
      file = files[0] ?? (await drive.files.create({
        requestBody: { name: 'Guestbook', parents: [parent], mimeType, appProperties: { wedding: 'guestbook' } },
        fields,
      }, options)).data;
    }
    if (!file.id || file.mimeType !== mimeType || !file.parents?.includes(parent) ||
        !file.ownedByMe || file.trashed || file.shared) throw new Error('Unexpected spreadsheet');
    if (!saved) db.prepare('INSERT INTO guestbook_sheet VALUES (1, ?)').run(file.id);
    return file.id;
  }

  return async function sync(id: string) {
    const spreadsheetId = await destination();
    const api = sheets.spreadsheets.values;
    const rows = (await api.get({ spreadsheetId, range: 'A:A' }, options)).data.values ?? [];
    if (!rows.length) {
      await api.update({ spreadsheetId, range: 'A1:E1', valueInputOption: 'RAW',
        requestBody: { values: [headers] } }, options);
    } else if (rows[0][0] !== headers[0]) throw new Error('Unexpected guestbook header');
    const note = db.prepare('SELECT guest_name, message, created_at FROM submissions WHERE id=?').get(id);
    if (!note) throw new Error('Missing submission');
    const links = db.prepare(`SELECT drive_file_id FROM media WHERE submission_id=?
      AND archive_status='archived' AND drive_file_id IS NOT NULL ORDER BY id`).all(id)
      .map(row => 'https://drive.google.com/open?id=' + encodeURIComponent(String(row.drive_file_id))).join('\n');
    const values = [[id, note.created_at, note.guest_name ?? '', note.message ?? '', links]];
    const input = { spreadsheetId, valueInputOption: 'RAW', requestBody: { values } };
    const number = rows.findIndex(row => row[0] === id) + 1;
    if (number) await api.update({ ...input, range: `A${number}:E${number}` }, options);
    else await api.append({ ...input, range: 'A:E', insertDataOption: 'INSERT_ROWS' }, options);
  };
}
