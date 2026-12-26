import { createAdminRoutes } from './routes/admin.ts';
import express from 'express';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createGuestRoutes } from './routes/guest.ts';
import type { AppConfig } from './services/event.ts';

export function createApp(options?: {
  database: DatabaseSync;
  config: AppConfig;
  clientDirectory?: string;
  clock?: () => Date;
}) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  if (options) {
    app.use(createAdminRoutes(options.database, options.config, options.clock));
    app.use(createGuestRoutes(options.database, options.config, options.clock));
  }

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'not_found' });
  });

  const clientDirectory = options?.clientDirectory;
  if (clientDirectory) {
    app.use(express.static(clientDirectory));
    app.get('/{*path}', (_request, response) => {
      response.sendFile(join(clientDirectory, 'index.html'));
    });
  }

  return app;
}
