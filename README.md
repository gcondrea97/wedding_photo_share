# wedding_photo_share

See the [Wedding Photo Share implementation guide](IMPLEMENTATION_PLAN.md) for the 18 development tasks, acceptance criteria, and instructions for resuming work.

## Local development

Use Node.js 24 and npm. Start the frontend and API from the repository root.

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

## Administrator sign-in

Open `/admin` directly. Guest invitations and event closing dates do not control administrator access. The page shows configuration guidance when sign-in is unavailable. The dashboard tools are planned for Task 13.

1. Create a Google OAuth web client. For local Vite development, register `http://localhost:5173/api/auth/google/callback` as an authorized redirect URI. Add your accounts as test users if the consent screen is in testing.
2. In your private environment set `APP_URL` to the browser origin, `GOOGLE_REDIRECT_URI` to that origin followed by `/api/auth/google/callback`, and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and comma-separated `ADMIN_EMAILS`. Production requires HTTPS. Restart the server.
3. At `/admin`, sign in with an allowed verified account, check the displayed email, then sign out and reload. Repeat with a different Google test account outside the allowlist to confirm rejection.

Login only requests OpenID and email. No Google tokens are stored. Sessions expire after 12 hours. Send authenticated mutations from the configured origin with `X-Admin-Request: 1`. Never commit credentials or session data.
