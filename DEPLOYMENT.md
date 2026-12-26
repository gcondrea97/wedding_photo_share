# Legacy Render deployment

Use [Ubuntu Server](UBUNTU.md) for the home laptop. This alternative uses a separate Google-backed disk with automatic deletion after archive. Never reuse a local-first disk here.

## Check the image

From the repository root with Docker, OpenSSL and a POSIX shell, run

```sh
docker build -t wedding-photo-share:check .
./deploy/check-docker.sh
```

The check uses an isolated disposable volume and disables external networking. It submits a HEIC fixture and a generated MP4 in local mode, replaces the container with a production configuration using a disposable local password, then checks SQLite, authentication, absence of Google jobs and media across a restart. No live Google access is tested.

## Prepare Render

1. Review the cost before creating resources. The Blueprint in [render.yaml](render.yaml) proposes one Standard instance in Frankfurt with a 20 GB persistent disk. Adjust for expected simultaneous uploads, retained previews and interruptions to Drive. Monitor disk space and Drive quota separately. Keep one process on one instance. Disk-backed deployments can interrupt uploads, so schedule maintenance outside the event.
2. Push the reviewed release to `work`. In Render choose **New → Blueprint**, connect the repository, select that branch and review the service and disk. Automatic service deploys are off. Use manual deploys for subsequent releases. The server serves both the web app and API on Render's PORT. Only /data persists. Use a fresh disk for production because the Google worker archives existing local uploads on startup.
3. Choose a stable HTTPS origin for APP_URL. If the assigned Render hostname differs from your initial choice, update both URL settings and Google registration before signing in or printing invitations. Set GOOGLE_REDIRECT_URI to that origin followed by `/api/auth/google/callback` exactly.
4. In Google Cloud enable Google Drive API and Google Sheets API for one project. Configure Google Auth Platform branding, contact details, audience and data access for OpenID, email and `https://www.googleapis.com/auth/drive.file`. Create a Web application OAuth client with the exact authorized redirect URI above. For personal accounts choose External. Publish to production and complete any required Google verification before final authorization. External Testing grants with Drive access can expire in seven days. Reconnect after publishing.
5. Enter GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET privately in Render. Set ADMIN_EMAILS to a comma-separated allowlist with the Drive owner first. Generate TOKEN_ENCRYPTION_KEY with `openssl rand -base64 32` and EVENT_TOKEN with `npm run --silent generate:event-token` in the source checkout. Save them separately in a password manager. Enter COUPLE_NAMES and WEDDING_DATE (YYYY-MM-DD). Review the Europe/Bucharest timezone and 30-day guest window. See [Drive setup](README.md#private-drive-archive) for optional destination settings before first consent. Keep invitation paths, OAuth query strings and cookies out of logs.
6. Apply the reviewed Blueprint. Verify `GET /api/health` and the homepage. Sign in at `/admin` as the owner and connect Drive. Health alone does not establish Google connectivity. Check available quota, the private folders and the guestbook spreadsheet.

## Live acceptance

Use an unprinted test invitation and synthetic media. Upload a photo, video and message. Record media counts, job states and Drive IDs privately. Restart the service through Render. Verify the same gallery previews, dashboard counts, private messages, Drive originals and Sheets row. Confirm pending work resumes without duplicates using a rehearsal service with a separate disk and account. Check that the first real upload after access-token expiry succeeds without signing in again. Repeat after eight days and shortly before the wedding. Monitor through guest closure and archive completion. Consent can be revoked, so keep the owner available to reconnect. Follow the [live checks](README.md#live-acceptance-check-for-task-11) from a configured rehearsal checkout. The production image excludes test scripts.

## Backup and recovery

- Before releases and regularly during collection, pause incoming traffic at the proxy, finish outstanding writes and wait for workers to drain. Keep an encrypted, access-controlled copy off the service. Back up Drive and Sheets separately. A disk snapshot alone cannot recover originals already removed after archival.
- For a stopped Docker service, archive the entire mounted directory including SQLite, WAL files, previews and uploads. For example, on a trusted host with encrypted storage and the service stopped, set VOLUME to its existing volume name, then run

```sh
umask 077
docker volume inspect "$VOLUME" >/dev/null &&
  docker run --rm --network none -v "$VOLUME:/data:ro" --entrypoint tar wedding-photo-share:check \
    -C /data -cf - wedding > "wedding-$(date -u +%Y%m%dT%H%M%SZ).tar"
```

- On Render, use the service shell during a quiet maintenance window. Create a consistent SQLite copy outside the data directory using the command below. Transfer it together with the uploads and previews from the same window over a trusted encrypted channel. Check that no files changed during transfer, repeat if needed and remove the temporary copy after verification. Keep the encryption key and release revision separately. Treat [Render disk snapshots](https://render.com/docs/disks) as a secondary recovery option.

```sh
umask 077
node --input-type=module <<'JS'
import {DatabaseSync, backup} from 'node:sqlite';
import {mkdtempSync} from 'node:fs';
const dir = mkdtempSync('/tmp/album-');
const db = new DatabaseSync('/data/wedding/wedding.sqlite', {readOnly:true});
await backup(db, dir+'/wedding.sqlite');
db.close();
console.log(dir);
JS
```

- Restore into an **empty** disk with the original release and no active writers. Preserve file ownership for the node user. For a live SQLite backup use the standalone backup database without any old WAL or SHM files. For a stopped archive restore the whole directory together. Keep the previous disk intact. Check integrity before enabling network access or workers.

```sh
node -e "const db=new (require('node:sqlite').DatabaseSync)('/data/wedding/wedding.sqlite',{readOnly:true}); console.log(db.prepare('PRAGMA integrity_check').all()); db.close()"
```

Expect one result of `ok`. Check preview files and pending originals against the database. Reconcile archived IDs and guestbook rows with Google before starting a single instance using the saved secrets. Verify owner access, quota, guest access and the queue before reopening traffic. Rehearse on an isolated copy before the event.
