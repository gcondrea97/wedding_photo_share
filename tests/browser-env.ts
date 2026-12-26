import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Preload in the Playwright server process only. Neither .env nor inherited
// application secrets should connect this server to the actual wedding.
const directory = mkdtempSync(join(tmpdir(), 'wedding-browser-'));
process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
for (const key of Object.keys(process.env)) {
  if (/^(GOOGLE_|ADMIN_|WEDDING_|ACCESS_DAYS_|MAX_|TOKEN_ENCRYPTION_|COUPLE_|WELCOME_)/.test(key)) {
    delete process.env[key];
  }
}
process.env.DATA_DIRECTORY = directory;
process.env.STORAGE_PROVIDER = 'local';
process.env.WEDDING_DATE = '2099-01-01';
