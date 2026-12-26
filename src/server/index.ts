import { manageUploads, startRecovery } from './services/recovery.ts';
import { startSheetWorker } from './workers/sheet-worker.ts';
import { startArchiveWorker } from './workers/archive-worker.ts';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { loadConfig } from './config/environment.ts';
import { openDatabase } from './database/index.ts';
import { startPreviewWorker } from './workers/preview-worker.ts';

process.umask(0o077);
const config = loadConfig();
const clientDirectory = process.argv.includes('--serve-client')
  ? fileURLToPath(new URL('../client/', import.meta.url))
  : undefined;
const database = openDatabase(config.DATA_DIRECTORY);

const uploads = manageUploads(database, config);
const stopRecovery = startRecovery(uploads);
const stopSheets = startSheetWorker(database, config);
const stopArchive = startArchiveWorker(database, config);
let stopWorker: (() => Promise<void>) | undefined;
const server = createApp({ database, config, clientDirectory, uploads }).listen(config.PORT, '0.0.0.0', () => {
  stopWorker = startPreviewWorker(database, config);
  console.log(`Listening on port ${config.PORT}`);
});

function stopServer() {
  const stopped = Promise.all([stopRecovery(), stopWorker?.(), stopArchive?.(), stopSheets?.()]);
  server.close(() => {
    void Promise.resolve(stopped).finally(() => database.close());
  });
}

process.once('SIGINT', stopServer);
process.once('SIGTERM', stopServer);
