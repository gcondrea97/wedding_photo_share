#!/bin/sh
# Exercise the release image on a disposable disk, without any external network.
set -eu
image=${1:-wedding-photo-share:check}
photo=$(base64 < tests/fixtures/rotated.heic | tr -d '\n')
disk=$(docker volume create)
container=
cleanup() {
  if [ -n "$container" ]; then docker logs "$container" 2>&1 | tail -15; docker rm -f "$container" >/dev/null; fi
  docker volume rm "$disk" >/dev/null
}
trap cleanup EXIT
start() {
  container=$(docker run -d --network none -v "$disk:/data" -e EVENT_TOKEN=container-test \
    -e WEDDING_DATE=2099-06-05 "$@" "$image")
  wait_ready
}
wait_ready() {
  docker exec --user node "$container" node -e '
    const url = "http://127.0.0.1:10000/api/health";
    const until = Date.now()+60000;
    async function check() {
      if ((await fetch(url).catch(()=>null))?.ok) return;
      if (Date.now() >= until) process.exit(1);
      setTimeout(check,500);
    }
    check()'
}
start -e NODE_ENV=test -e STORAGE_PROVIDER=local -e APP_URL=http://localhost:10000
docker exec --user node -i "$container" node --input-type=module - "$photo" <<'JS'
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
const base = 'http://127.0.0.1:10000';
assert.match(readFileSync('/proc/1/status','utf8'), /^Uid:\s+1000\s/m);
assert.match(await (await fetch(base)).text(), /id="root"/);
const invitation = await fetch(base+'/w/container-test',{redirect:'manual'});
assert.equal(invitation.status,302);
const cookie = invitation.headers.get('set-cookie').split(';')[0];
const files = [
  {name:'test.heic',type:'image/heic',body:Buffer.from(process.argv[2],'base64')},
  {name:'test.mp4',type:'video/mp4',body:execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi',
    '-i','color=blue:s=96x64:r=8','-t','1','-c:v','libx264','-threads','1','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'])}
];
const batch = {id:crypto.randomUUID(),files:files.map(({name,type,body})=>({id:crypto.randomUUID(),name,type,size:body.length}))};
const registration = await fetch(base+'/api/submissions',{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(batch)});
assert.equal(registration.status,201);
for (const [i,file] of batch.files.entries()) {
  const headers = {cookie,'Tus-Resumable':'1.0.0','X-Upload-Id':file.id};
  const upload = await fetch(base+'/api/uploads',{method:'POST',headers:{...headers,'Upload-Length':String(file.size)}});
  assert.equal(upload.status,201);
  const sent = await fetch(base+'/api/uploads/'+file.id,{method:'PATCH',headers:{...headers,
    'Content-Type':'application/offset+octet-stream','Upload-Offset':'0'},body:files[i].body});
  assert.equal(sent.status,204);
}
const until = Date.now()+90000;
while (true) {
  const result = await (await fetch(base+'/api/gallery',{headers:{cookie}})).json();
  if (result.items.length === 2) break;
  assert.ok(Date.now()<until,'Previews did not finish');
  await sleep(500);
}
console.log('Guest access, HEIC and video processing passed.');
JS
password=$(openssl rand -hex 20)
setting=$(printf '%s' "$password" | docker exec --user node -i "$container" node dist/server/set-password.js)
docker stop -t 30 "$container" >/dev/null
docker rm "$container" >/dev/null
container=
# A local production server must retain every original without Drive credentials.
start -e APP_URL=https://example.com -e "$setting"
snapshot() {
  docker exec --user node -i "$container" node --input-type=module - "$password" <<'JS'
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = '/data/wedding';
const db = new DatabaseSync(dir+'/wedding.sqlite',{readOnly:true});
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
const jobs = db.prepare("SELECT id,kind FROM jobs WHERE status='pending' ORDER BY id").all();
assert.equal(jobs.filter(j=>j.kind==='archive').length,0);
assert.equal(jobs.filter(j=>j.kind==='sheet').length,0);
const url = 'http://127.0.0.1:10000/api/';
const login = await fetch(url+'auth/password',{method:'POST',
  headers:{origin:'https://example.com','X-Admin-Request':'1','Content-Type':'application/json'},
  body:JSON.stringify({password:process.argv[2]})});
assert.equal(login.status,204);
const cookie = login.headers.get('set-cookie').split(';')[0];
const info = await (await fetch(url+'admin/transfer',{headers:{cookie}})).json();
assert.equal(info.state,'idle');
assert.equal(info.files,2);
const rows = db.prepare("SELECT * FROM media WHERE processing_status='ready' ORDER BY id").all();
assert.equal(rows.length,2);
const hash = createHash('sha256').update(JSON.stringify(jobs));
for (const row of rows) {
  const original = readFileSync(dir+'/uploads/'+row.id);
  assert.equal(original.length,row.size_bytes);
  hash.update(original);
  for (const name of [row.preview_path,row.thumbnail_path]) {
    const bytes=readFileSync(dir+'/previews/'+name);
    assert.ok(bytes.length);
    hash.update(bytes);
  }
}
console.log(hash.digest('hex'));
db.close();
JS
}
before=$(snapshot)
docker restart -t 30 "$container" >/dev/null
wait_ready
after=$(snapshot)
test "$before" = "$after"
echo 'SQLite, local authentication, originals, thumbnails and previews survived the restart.'
