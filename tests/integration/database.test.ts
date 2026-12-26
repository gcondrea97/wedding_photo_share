import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { openDatabase } from '../../src/server/database/index.ts';

test('migrates a new database and preserves a submission when reopened', () => {
  const directory = mkdtempSync(join(tmpdir(), 'wedding-db-'));
  const submissionId = randomUUID();
  const createdAt = new Date().toISOString();
  try {
    {
      using database = openDatabase(directory);
      for (const name of ['uploads', 'originals', 'previews']) {
        expect(statSync(join(directory, name)).isDirectory()).toBe(true);
      }
      expect(database.prepare('PRAGMA journal_mode').get()).toMatchObject({ journal_mode: 'wal' });
      database.prepare('INSERT INTO submissions (id, message, created_at) VALUES (?, ?, ?)')
        .run(submissionId, 'Casă de piatră!', createdAt);
    }

    using database = openDatabase(directory);
    expect(database.prepare('SELECT message FROM submissions WHERE id = ?').get(submissionId))
      .toMatchObject({ message: 'Casă de piatră!' });
    expect(() => database.prepare(`
      INSERT INTO media (id, submission_id, kind, size_bytes, original_name, created_at)
      VALUES (?, ?, 'photo', 100, 'photo.jpg', ?)
    `).run(randomUUID(), randomUUID(), createdAt)).toThrow(/FOREIGN KEY constraint failed/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
