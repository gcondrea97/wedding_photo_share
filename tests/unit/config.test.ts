import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { expect, test } from 'vitest';
import { loadConfig } from '../../src/server/config/environment.ts';

test('the example file starts in local mode without external credentials', () => {
  const example = parseEnv(readFileSync('.env.example', 'utf8'));
  expect(loadConfig(example)).toMatchObject({
    PORT: 3000,
    STORAGE_PROVIDER: 'local',
    GOOGLE_CLIENT_SECRET: undefined,
    EVENT_TOKEN: undefined,
  });
});

test('rejects invalid numbers, calendar dates and time zones', () => {
  expect(() => loadConfig({
    PORT: '65536',
    WEDDING_DATE: '2027-02-29',
    WEDDING_TIMEZONE: 'Invalid/Zone',
  })).toThrow(/PORT.*WEDDING_DATE.*WEDDING_TIMEZONE/);
});

test('production requires an invitation token and Google OAuth configuration', () => {
  expect(() => loadConfig({ NODE_ENV: 'production' }))
    .toThrow(/STORAGE_PROVIDER.*EVENT_TOKEN.*GOOGLE_CLIENT_ID.*GOOGLE_CLIENT_SECRET.*GOOGLE_REDIRECT_URI/);
});

test('Google sign-in requires a callback on the configured application origin', () => {
  expect(() => loadConfig({ GOOGLE_REDIRECT_URI: 'https://other.example/api/auth/google/callback' }))
    .toThrow(/GOOGLE_REDIRECT_URI/);
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/ADMIN_EMAILS.*APP_URL/);
});

test('Drive needs an owner and a valid encryption key', () => {
  expect(() => loadConfig({ STORAGE_PROVIDER: 'google', TOKEN_ENCRYPTION_KEY: 'short' }))
    .toThrow(/ADMIN_EMAILS.*TOKEN_ENCRYPTION_KEY/);
});

test('private storage cannot live inside public or compiled assets', () => {
  for (const directory of ['public', 'public/uploads', 'dist/client/private']) {
    expect(() => loadConfig({ DATA_DIRECTORY: directory })).toThrow(/DATA_DIRECTORY/);
  }
});
