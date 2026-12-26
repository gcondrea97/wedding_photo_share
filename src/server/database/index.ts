import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrations } from './migrations.ts';

export function openDatabase(dataDirectory: string): DatabaseSync {
  for (const directory of ['uploads', 'originals', 'previews']) {
    mkdirSync(join(dataDirectory, directory), { recursive: true, mode: 0o700 });
  }

  const database = new DatabaseSync(join(dataDirectory, 'wedding.sqlite'));
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    database.exec('BEGIN IMMEDIATE');
    const currentVersion = Number(database.prepare('PRAGMA user_version').get()?.user_version);

    if (currentVersion > (migrations.at(-1)?.version ?? 0)) {
      throw new Error('The database schema is newer than this application.');
    }
    for (const migration of migrations) {
      if (migration.version <= currentVersion) continue;
      database.exec(migration.sql);
      database.exec(`PRAGMA user_version = ${migration.version}`);
    }

    database.exec('COMMIT');
    return database;
  } catch (error) {
    // Closing an uncommitted connection rolls back its migration transaction.
    database.close();
    throw error;
  }
}
