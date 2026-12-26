import { resolve, sep } from 'node:path';
import { z } from 'zod';

const blankAsUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const optionalText = z.preprocess(blankAsUndefined, z.string().trim().min(1).optional());
const httpUrl = z.url({ protocol: /^https?$/ });
const positiveInteger = z.coerce.number().int().positive();

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: positiveInteger.max(65535).default(3000),
  APP_URL: httpUrl.default('http://localhost:5173'),
  COUPLE_NAMES: optionalText,
  WEDDING_DATE: z.preprocess(blankAsUndefined, z.iso.date().optional()),
  WEDDING_TIMEZONE: z.string().refine((value) => {
    try {
      new Intl.DateTimeFormat('ro-RO', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }).default('Europe/Bucharest'),
  WELCOME_MESSAGE: optionalText,
  EVENT_TOKEN: optionalText,
  ACCESS_DAYS_AFTER_WEDDING: positiveInteger.default(30),
  STORAGE_PROVIDER: z.enum(['local', 'google']).default('local'),
  DATA_DIRECTORY: z.string().trim().min(1).default('./data').transform((value) => resolve(value)),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,
  GOOGLE_REDIRECT_URI: z.preprocess(blankAsUndefined, httpUrl.optional()),
  GOOGLE_DRIVE_FOLDER_ID: optionalText,
  GOOGLE_SHEET_ID: optionalText,
  ADMIN_EMAILS: z.string().default('').transform((value) =>
    value.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
  ).pipe(z.array(z.email())),
  ADMIN_PASSWORD_HASH: z.preprocess(blankAsUndefined, z.string().regex(/^[a-f0-9]{32}:[a-f0-9]{64}$/).optional()),
  SESSION_SECRET: optionalText,
  TOKEN_ENCRYPTION_KEY: optionalText,
  MAX_PHOTO_MB: positiveInteger.default(30),
  MAX_VIDEO_MB: positiveInteger.default(200),
  MAX_VIDEO_SECONDS: positiveInteger.default(60),
}).superRefine((config, context) => {
  if (['public', 'dist'].some(directory => config.DATA_DIRECTORY === resolve(directory)
    || config.DATA_DIRECTORY.startsWith(resolve(directory) + sep))) {
    context.addIssue({ code: 'custom', path: ['DATA_DIRECTORY'], message: 'Keep private storage outside web assets' });
  }
  const required: Array<keyof typeof config> = [];
  if (config.NODE_ENV === 'production') {
    required.push('EVENT_TOKEN');
    if (!config.APP_URL.startsWith('https://')) {
      context.addIssue({ code: 'custom', path: ['APP_URL'], message: 'HTTPS required' });
    }
    if (config.STORAGE_PROVIDER === 'local') required.push('ADMIN_PASSWORD_HASH', 'WEDDING_DATE');
  }
  if (config.STORAGE_PROVIDER === 'google' && config.ADMIN_PASSWORD_HASH) {
    context.addIssue({ code: 'custom', path: ['STORAGE_PROVIDER'], message: 'Use local storage with password login' });
  }
  if (config.STORAGE_PROVIDER === 'google' || (config.ADMIN_PASSWORD_HASH &&
      (config.GOOGLE_CLIENT_ID || config.GOOGLE_CLIENT_SECRET || config.GOOGLE_REDIRECT_URI))) {
    required.push('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI');
    if (!config.ADMIN_EMAILS.length) {
      context.addIssue({ code: 'custom', path: ['ADMIN_EMAILS'], message: 'Drive owner required' });
    }
    const key = config.TOKEN_ENCRYPTION_KEY;
    if (!key || Buffer.from(key, 'base64').length !== 32 || Buffer.from(key, 'base64').toString('base64') !== key) {
      context.addIssue({ code: 'custom', path: ['TOKEN_ENCRYPTION_KEY'], message: 'Expected 32 base64-encoded bytes' });
    }
  }
  if (config.GOOGLE_REDIRECT_URI &&
      config.GOOGLE_REDIRECT_URI !== new URL('/api/auth/google/callback', config.APP_URL).href) {
    context.addIssue({ code: 'custom', path: ['GOOGLE_REDIRECT_URI'], message: 'Invalid callback URL' });
  }
  for (const key of required) {
    if (!config[key]) context.addIssue({ code: 'custom', path: [key], message: 'Required' });
  }
});

export function loadConfig(environment: NodeJS.ProcessEnv = process.env) {
  const result = environmentSchema.safeParse(environment);
  if (!result.success) {
    // Report keys only because configuration can contain secrets and personal data.
    const keys = new Set(result.error.issues.map((issue) => issue.path[0]));
    throw new Error(`Invalid or missing environment configuration: ${[...keys].join(', ')}`);
  }
  return result.data;
}
