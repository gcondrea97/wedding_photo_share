import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createLocalStorage } from '../storage/local.ts';
import type { AppConfig } from '../services/event.ts';
import { InvalidMedia, makePreview } from './preview-media.ts';

type PreviewJob = {
  id: string;
  media_id: string;
  attempts: number;
};

export function startPreviewWorker(database: DatabaseSync, config: AppConfig) {
  const storage = createLocalStorage(config.DATA_DIRECTORY);
  const directory = join(config.DATA_DIRECTORY, 'previews');
  const controller = new AbortController();
  const { signal } = controller;

  // This deployment runs one server and one worker on the persistent disk.
  database.prepare("UPDATE jobs SET status = 'pending' WHERE kind = 'preview' AND status = 'running'").run();
  const claim = database.prepare(`
    UPDATE jobs SET status = 'running' WHERE id = (
      SELECT id FROM jobs
      WHERE kind = 'preview' AND status = 'pending' AND next_attempt_at <= ?
      ORDER BY next_attempt_at, id LIMIT 1
    )
    RETURNING id, media_id, attempts
  `);

  function complete(job: PreviewJob, result: {
    status: 'ready' | 'rejected' | 'failed';
    previewPath?: string;
    thumbnailPath?: string;
    error?: string;
  }) {
    database.exec('BEGIN');
    try {
      database.prepare(`
        UPDATE media SET processing_status = ?, preview_path = ?, thumbnail_path = ? WHERE id = ?
      `).run(result.status, result.previewPath ?? null, result.thumbnailPath ?? null, job.media_id);
      database.prepare('UPDATE jobs SET status = ?, last_error = ? WHERE id = ?')
        .run(result.status === 'ready' ? 'completed' : 'failed', result.error ?? null, job.id);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  async function processJob(job: PreviewJob) {
    const media = database.prepare('SELECT kind FROM media WHERE id = ?').get(job.media_id);
    if (media?.kind !== 'photo' && media?.kind !== 'video') {
      complete(job, { status: 'failed', error: 'Media record is missing.' });
      return;
    }
    try {
      const paths = await makePreview({
        id: job.media_id, kind: media.kind, storage, directory,
        maxVideoSeconds: config.MAX_VIDEO_SECONDS, signal,
      });
      if (!signal.aborted) complete(job, { status: 'ready', ...paths });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof InvalidMedia) {
        complete(job, { status: 'rejected', error: error.message });
        return;
      }

      const attempts = job.attempts + 1;
      const message = 'Preview processing did not complete.';
      if (attempts >= 3) {
        complete(job, { status: 'failed', error: message });
        database.prepare('UPDATE jobs SET attempts = ? WHERE id = ?').run(attempts, job.id);
        return;
      }
      const nextAttempt = new Date(Date.now() + 2 ** attempts * 1000).toISOString();
      database.prepare("UPDATE jobs SET status = 'pending', attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?")
        .run(attempts, nextAttempt, message, job.id);
    }
  }

  let pending: ReturnType<typeof setTimeout>;
  let active: Promise<void> | undefined;
  function tick() {
    if (signal.aborted) return;
    active = (async () => {
      const job = claim.get(new Date().toISOString()) as PreviewJob | undefined;
      if (job) await processJob(job);
      return job !== undefined;
    })().then(
      (processed) => schedule(processed ? 0 : 500),
      () => {
        console.error('Preview worker could not update the queue.');
        schedule(1000);
      },
    );
  }
  function schedule(delay: number) {
    if (!signal.aborted) pending = setTimeout(tick, delay);
  }
  schedule(0);

  return async function stop() {
    controller.abort();
    clearTimeout(pending);
    await active;
  };
}
