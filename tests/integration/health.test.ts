import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';

test('the health endpoint reports the service is running', async () => {
  const response = await request(createApp()).get('/api/health');
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ status: 'ok' });
});
