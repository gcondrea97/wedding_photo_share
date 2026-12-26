import type { ErrorRequestHandler } from 'express';
import type { manageUploads } from './services/recovery.ts';
import { rateLimit } from './services/limits.ts';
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
  uploads?: ReturnType<typeof manageUploads>;
  clock?: () => Date;
}) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  if (options) {
    app.use('/api/auth/google', rateLimit(120, options.clock ?? (() => new Date())));
    app.use(createAdminRoutes(options.database, options.config, options.clock));
    app.use(createGuestRoutes(options.database, options.config, options.clock, options.uploads));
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

  // Never send parser/SDK exceptions (which can include payloads or URLs) to Express's default logger.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const safeError: ErrorRequestHandler = (error, _request, response, _next) => {
    if (response.headersSent) { response.destroy(); return; }
    const status = error?.code === 'ENOSPC' ? 507 : [400, 413, 415].includes(error?.status) ? error.status : 500;
    if (status >= 500) console.error('Request could not be completed.');
    response.status(status).json({ error: status < 500 ? 'invalid_request' : 'service_error' });
  };
  app.use(safeError);
  return app;
}
