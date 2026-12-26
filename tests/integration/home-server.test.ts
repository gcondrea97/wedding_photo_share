import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { expect, test } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { snapshot } from '../../src/server/backup.ts';
import { loadConfig } from '../../src/server/config/environment.ts';
import { openDatabase } from '../../src/server/database/index.ts';
import { passwordHash } from '../../src/server/services/password.ts';
import { beginTransfer, transferStatus } from '../../src/server/services/transfer.ts';

const password = 'example for tests only';
const headers = { Origin: 'http://localhost:5173', 'X-Admin-Request': '1' };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'album-local-'));
  const database = openDatabase(dir);
  return { dir, database, [Symbol.dispose]() { database.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('password login works without Google, guards changes and exports, expires, and throttles attempts', async () => {
  using ctx = setup();
  const { database, dir } = ctx;
  const hash = await passwordHash(password);
  const production = loadConfig({ NODE_ENV: 'production', EVENT_TOKEN: 'invite', WEDDING_DATE: '2099-06-05',
    APP_URL: 'https://album.example.org', ADMIN_PASSWORD_HASH: hash });
  expect(production.STORAGE_PROVIDER).toBe('local');
  const config = loadConfig({ DATA_DIRECTORY: dir, ADMIN_PASSWORD_HASH: hash });
  let now = Date.now();
  const agent = request.agent(createApp({ config, database, clock: () => new Date(now) }));
  await agent.get('/api/admin/guestbook.csv').expect(401);
  await agent.get('/api/auth/google').expect(404);
  await agent.post('/api/auth/password').send({ password }).expect(403);
  const login = (value: string) => agent.post('/api/auth/password').set(headers).send({ password: value });
  await login('wrong').expect(401);
  await login(password).expect(204);
  await agent.get('/api/admin/session').expect(200, { local: true, email: 'Administrator' });
  await agent.get('/api/admin/transfer').expect(200).expect(r => { expect(r.body.state).toBe('idle'); });
  await agent.post('/api/admin/transfer/start').expect(403);
  await agent.post('/api/admin/transfer/start').set(headers).expect(409);
  database.prepare('INSERT INTO submissions(id,created_at,guest_name,message) VALUES (?,?,?,?)')
    .run('id', 'now', '=formula', 'Mulțumim, "miri"');
  const file = await agent.get('/api/admin/guestbook.csv').expect(200);
  expect(file.text).toContain(`"'=formula","Mulțumim, ""miri"""`);
  now += 13 * 3600000;
  await agent.get('/api/admin/transfer').expect(401);
  for (let i=0; i<5; i++) await agent.post('/api/auth/password').set(headers).send({}).expect(400);
  await login(password).expect(429);
});

test('manual transfer checks quota, persists pauses and isolates later arrivals', () => {
  using ctx = setup();
  const { database: db, dir } = ctx;
  db.exec("INSERT INTO submissions(id,created_at) VALUES('s','today')");
  const insert = db.prepare(`INSERT INTO media(id,submission_id,kind,size_bytes,original_name,created_at)
    VALUES(?,'s','photo',100,'x.png','today')`);
  insert.run('first');
  expect(beginTransfer(db,'start',99)).toBe(507);
  expect(beginTransfer(db,'start',100)).toBe(204);
  expect(beginTransfer(db,'start',100)).toBe(409);
  db.exec("UPDATE transfer SET state='paused'");
  insert.run('later');
  using reopened = openDatabase(dir);
  expect(transferStatus(reopened,dir)).toMatchObject({ state: 'paused', files: 2, waiting: 1 });
  expect(beginTransfer(reopened,'resume',100)).toBe(204);
  expect(transferStatus(reopened,dir)).toMatchObject({ waiting: 1 });
});

test.skipIf(!existsSync('/dev/shm'))('incremental backup restores consistent SQLite and immutable media on another filesystem', async () => {
  using ctx = setup();
  const { database: db, dir } = ctx;
  const disk = mkdtempSync('/dev/shm/wedding-');
  try {
    db.exec(`INSERT INTO submissions(id,created_at) VALUES('s','today');
      INSERT INTO media(id,submission_id,kind,size_bytes,original_name,created_at) VALUES('photo','s','photo',4,'x.png','today');
      UPDATE transfer SET state='running';`);
    writeFileSync(join(dir,'uploads/photo'),'data');
    await expect(snapshot(dir, dir)).rejects.toThrow('Separate disk');
    const first = await snapshot(dir,disk);
    const second = await snapshot(dir,disk);
    expect(statSync(join(disk,first,'uploads/photo')).ino).toBe(statSync(join(disk,second,'uploads/photo')).ino);
    using restored = openDatabase(join(disk,second));
    expect(transferStatus(restored,dir)).toMatchObject({ state:'paused', files:1 });
    expect(readFileSync(join(disk,second,'uploads/photo'),'utf8')).toBe('data');
  } finally { rmSync(disk,{recursive:true,force:true}); }
});

test('50 guest sessions resume concurrent chunked uploads without Google', async () => {
  using ctx = setup();
  const { database, dir } = ctx;
  const app = createApp({ database, config: loadConfig({ DATA_DIRECTORY: dir, EVENT_TOKEN: 'test' }) });
  const photo = readFileSync('tests/fixtures/rotated.heic');
  const tus = { 'Tus-Resumable': '1.0.0' };
  const clients = await Promise.all(Array.from({ length: 50 },async () => {
    const guest = request.agent(app);
    await guest.get('/w/test').expect(302);
    const id = randomUUID();
    await guest.post('/api/submissions').send({id:randomUUID(), files:[{id,name:'photo.heic',size:photo.length,type:'image/heic'}]}).expect(201);
    await guest.post('/api/uploads').set(tus).set('X-Upload-Id',id).set('Upload-Length',String(photo.length)).expect(201);
    return {guest,id};
  }));
  await Promise.all(clients.map(async ({guest,id}) => {
    const url = '/api/uploads/'+id;
    const patch = (n: number, body: Buffer) => guest.patch(url).set(tus).set('Upload-Offset', String(n))
      .set('Content-Type','application/offset+octet-stream').send(body).expect(204);
    await patch(0,photo.subarray(0,100));
    await guest.head(url).set(tus).expect('Upload-Offset','100');
    await patch(100,photo.subarray(100));
    expect(readFileSync(join(dir,'uploads',id)).equals(photo)).toBe(true);
  }));
  expect(transferStatus(database,dir)).toMatchObject({files:50,waiting:50,state:'idle'});
},30000);
