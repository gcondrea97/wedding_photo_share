# wedding_photo_share

See the [Wedding Photo Share implementation guide](IMPLEMENTATION_PLAN.md) for the 18 development tasks, acceptance criteria, and instructions for resuming work.

**Production on the home laptop** — Follow [the Romanian Ubuntu guide](UBUNTU.md) for Docker Compose, Cloudflare Tunnel, password setup, backups and manual Drive transfers. Use local storage throughout. No Google account is required to collect media.

The [Render deployment](DEPLOYMENT.md) remains a legacy alternative for a separate disk. Never switch the home data directory to automatic Google storage. That mode can remove archived originals.

## Local development

Use Node.js 24.7+ (24.x) and npm. Start the frontend and API from the repository root.

```sh
npm ci
npm run dev
```

Open the frontend at port 5173. Vite forwards `/api` requests to Express on port 3000 by default. The health endpoint is `/api/health`. Copy `.env.example` to `.env` if you need to change the API port.

On startup, Express validates the environment and applies pending SQLite migrations. The database and media directories live under `DATA_DIRECTORY`, which defaults to `./data`. Keep that directory outside the frontend's public and build directories. Local development works without Google credentials.

Preview processing and its integration test require `ffmpeg` and `ffprobe` with H.264, AAC and WebP support, plus `heif-convert` from libheif with HEVC decoding. Keep these executables on `PATH`. The app runs one preview worker and writes its outputs to `DATA_DIRECTORY/previews`.

To try guest access, run `npm run --silent generate:event-token` and put the result in `EVENT_TOKEN` in your local `.env`. Set `WEDDING_DATE` in `YYYY-MM-DD` format and restart the server. Open `/w/<your-token>` on the frontend to enter as a guest. Keep the token private and share the invitation URL only with guests. Guest access closes at midnight at the start of the configured closing date, calculated by adding `ACCESS_DAYS_AFTER_WEDDING` to the wedding date in `WEDDING_TIMEZONE`.

```sh
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

The browser test builds the app and runs it against Express. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use an existing Chromium installation. To start the built app separately, run `npm run build` followed by `npm start`.

See [PROGRESS.md](PROGRESS.md) for the current implementation status.

### Automated regression coverage

The browser server runs the compiled app with temporary local storage and an isolated event. Its preload clears inherited Google settings and skips the local environment file. The two-session test starts its own loopback server and simulates Google authentication. The separate `npm run verify:drive` command below is the live check and is excluded from both automated suites.

| Scenario | Test files under tests/ |
|---|---|
| Decode the QR, accept or reject an invitation, upload two photos and moderate a private submission | `e2e/journey.spec.ts`, `integration/admin.test.ts` |
| Resume interrupted transfers, recover jobs after restart, reject unsupported files and oversized videos | `integration/uploads.test.ts`, `integration/recovery.test.ts` |
| HEIC orientation and video processing | `integration/previews.test.ts` |
| Private standalone messages, gallery privacy, blocked previews and expired invitations | `integration/guestbook.test.ts`, `integration/gallery.test.ts`, `integration/guest.test.ts` |
| Drive outage and retry without duplicate files or spreadsheet rows | `integration/drive.test.ts`, `integration/sheets.test.ts` |

The HEIC fixtures contain the same synthetic scene. The rotated variant adds a quarter-turn counterclockwise orientation property. The preview test checks the position of a colored patch in both the thumbnail and the larger image.

## Local administrator

Generate ADMIN_PASSWORD_HASH from stdin with `npm run --silent admin:password` using the hidden-input example in [UBUNTU.md](UBUNTU.md). Keep the result private. Set EVENT_TOKEN, WEDDING_DATE and a permanent HTTPS APP_URL in production. At /admin, local password sessions expire after 12 hours. The dashboard offers private CSV exports and transfer controls. A second disk and scheduled backup are strongly recommended.

## Administrator sign-in

The Google login, automatic Drive and Sheets instructions below apply only to the legacy Google profile. For local storage follow [manual consent and copy](UBUNTU.md#5-copiere-opțională-în-drive).

Open `/admin` directly. Guest invitations and event closing dates do not control administrator access. The page shows configuration guidance when sign-in is unavailable.

1. Create a Google OAuth web client. For local Vite development, register `http://localhost:5173/api/auth/google/callback` as an authorized redirect URI. Add your accounts as test users if the consent screen is in testing.
2. In your private environment set `APP_URL` to the browser origin, `GOOGLE_REDIRECT_URI` to that origin followed by `/api/auth/google/callback`, and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and comma-separated `ADMIN_EMAILS`. Production requires HTTPS. Restart the server.
3. At `/admin`, sign in with an allowed verified account, check the displayed email, then sign out and reload. Repeat with a different Google test account outside the allowlist to confirm rejection.

Login only requests OpenID and email. Only the separate Drive consent flow stores an encrypted refresh token. Sessions expire after 12 hours. Send authenticated mutations from the configured origin with `X-Admin-Request: 1`. Never commit credentials or session data.

## Private Drive archive

1. Complete administrator sign-in setup above, enable Google Drive API and Google Sheets API for the same project and add the `https://www.googleapis.com/auth/drive.file` scope to the consent configuration. Only the **first** address in `ADMIN_EMAILS` can authorize the archive. Keep that owner stable.
2. Generate a secret with `openssl rand -base64 32`. Put the result in `TOKEN_ENCRYPTION_KEY` in your private environment. Back it up separately from SQLite. The key protects the offline refresh token using AES-256-GCM. Changing the key requires reauthorization.
3. Set `STORAGE_PROVIDER=google`. Use a separate, empty `DATA_DIRECTORY` for rehearsal. Switching an existing directory to Google queues its pending originals, including local test uploads.
4. Leave `GOOGLE_DRIVE_FOLDER_ID` blank to create a private **Wedding Memories** folder in the owner's My Drive. Alternatively supply the ID of an existing private folder owned by this account and already authorized for this OAuth app. A folder ID alone does not grant access under `drive.file`. The app remembers the destination in SQLite and refuses a different destination or a shared folder.
5. Restart the server, sign in at `/admin`, select **Conectează Google Drive** and approve offline access as the owner. The worker creates **Photos** and **Videos**. The authorization status confirms saved consent only. Check the actual folders before relying on the archive. External OAuth apps in Google testing mode may need reauthorization after seven days.

### Live acceptance check for Task 11

After consent and folder creation, run `npm run verify:drive` in the same environment as the server. It reads the saved authorization and folder IDs from SQLite in read-only mode. A temporary database isolates the test queue from guest submissions. The command uploads one generated PNG and one generated MP4, simulates a lost archive confirmation on the video, retries, checks for duplicate names in the intended folders and compares both downloads byte for byte. It leaves the two samples in Drive for inspection. Each new run creates new samples. The automated test suite uses a fake Drive and never runs this command against Google.

For a separate end-to-end check, upload a disposable photo and short clip using a test invitation. Check the correct private folders, download both originals and compare their SHA-256 hashes with the source files. Interrupt connectivity during a third upload to Drive, then restore it and restart the server. Confirm that only one copy appears and its bytes match. Check that the gallery still works after cleanup.

Archive jobs are durable and retry with exponential delays from five seconds up to one hour. The server verifies size and the available SHA-256 or MD5 checksum. Local originals are removed only once both archival and preview creation succeed. A failed preview retains its original. Use one server process per data directory. Inspect pending work with the following read-only query on the configured wedding.sqlite file.

```sql
SELECT status, attempts, next_attempt_at, last_error FROM jobs
WHERE kind = 'archive' AND status <> 'completed';
```

## Private guestbook spreadsheet

With Google storage enabled, the server queues existing and new submissions. After the owner grants Drive access and the wedding folder is ready, the first sync creates a private **Guestbook** spreadsheet in that folder. It uses the same restricted Drive permission. Leave `GOOGLE_SHEET_ID` blank for automatic creation. To supply an existing spreadsheet, use an app-authorized, private spreadsheet in the same folder with an empty first tab. Reserve that tab for the worker and keep the first column of submission IDs intact.

Each row contains the submission ID, UTC timestamp, optional name, message and private Drive links. Only verified archives are linked. The worker writes with `RAW` and looks up the submission ID before each retry. It updates the same row as new files finish archiving. Single-server operation is required.

For live verification, submit a message starting with an equals sign and another with two files. Confirm the first displays as literal text. Check the second row gains two links accessible only to the owner. Interrupt connectivity and restore it, then confirm each ID appears once.

## Dashboard and printed invitations

In `/admin`, **Eveniment** shows counts, background work and storage. Use the refresh button to reload the totals. Pausing uploads leaves standalone messages available. Pausing the gallery blocks guest access to previews. **Fișiere** lets administrators hide and restore items while preserving their originals. **Mesaje** is private.

Set `APP_URL` to the permanent HTTPS origin and configure `EVENT_TOKEN`, `COUPLE_NAMES` and `WEDDING_DATE` before printing. **Cod QR** offers PNG, SVG and an A5 portrait sign. Development signs are marked as test copies. Keep the token and URL stable once printed. Anyone with the invitation link can enter the guest area during the event window.

Print at actual size with browser headers and footers disabled. Scan the printed copy with iPhone and Android cameras, verify the wedding details, upload a disposable photo and check the gallery on a second device. Repeat after any production URL or token change.

## Upload safety and recovery

Run one application process per persistent disk. Keep `DATA_DIRECTORY` outside public assets and build output. The server creates new files under a private process umask. Vite excludes the configured data directory and SQLite files. Restrict permissions on existing disks separately. Configure any hosting proxy to omit invitation paths, OAuth query strings, cookies and request bodies from logs. The application's error handler emits fixed messages.

- Guests sharing Wi-Fi have independent limits of 30 submission requests and 1,200 guest API requests per minute per session. Invitation requests have a separate ceiling of 1,200 per minute per source address. Counters are process-local. A 429 response includes the waiting time in seconds.
- New batches reserve their full size, including incomplete unexpired slots. The disk check keeps 256 MiB free for system work and checks each write again. Google mode also counts unarchived media against remaining Drive capacity. If quota cannot be verified, new media registrations receive 503. If space is insufficient, they receive 507. Private text messages remain available. Existing accepted originals remain on disk until successful archival and preview creation.
- At startup and every five minutes, the server checks pending sessions. It validates complete files and schedules missing processing before removing abandoned partial data. Successful chunks extend the session by 24 hours. An expired incomplete submission needs a new upload.
- In **Administrare → Eveniment**, check pending, retrying, failed and incompatible files. After correcting a disk or Google service issue, **Reîncearcă operațiunile** reschedules transient preview failures and pending Drive or Sheets retries. Rejected formats remain excluded. Administrators retain access after guest closure.
