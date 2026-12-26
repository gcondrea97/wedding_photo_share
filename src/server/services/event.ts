import type { DatabaseSync } from 'node:sqlite';
import type { loadConfig } from '../config/environment.ts';

export type AppConfig = ReturnType<typeof loadConfig>;

export function readEvent(database: DatabaseSync, config: AppConfig, now: Date) {
  const settings = database.prepare('SELECT * FROM settings WHERE id = 1').get();
  const weddingDate = (settings?.wedding_date as string | null) ?? config.WEDDING_DATE;
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: config.WEDDING_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);

  // Compare calendar dates so daylight saving changes never shorten the window.
  const closed = weddingDate !== undefined &&
    Date.parse(localDate) >= Date.parse(weddingDate) + config.ACCESS_DAYS_AFTER_WEDDING * 86_400_000;

  return {
    closed,
    coupleNames: (settings?.couple_names as string | null) ?? config.COUPLE_NAMES ?? null,
    weddingDate: weddingDate ?? null,
    welcomeMessage: (settings?.welcome_message as string | null) ?? config.WELCOME_MESSAGE ?? null,
    uploadsEnabled: !closed && settings?.uploads_enabled === 1,
    galleryEnabled: !closed && settings?.gallery_enabled === 1,
    uploadLimits: {
      photoBytes: config.MAX_PHOTO_MB * 1_000_000,
      videoBytes: config.MAX_VIDEO_MB * 1_000_000,
      videoSeconds: config.MAX_VIDEO_SECONDS,
    },
  };
}
