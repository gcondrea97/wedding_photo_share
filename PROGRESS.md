# Wedding Photo Share — Progress

## Current status

- Phase 6 is underway. External acceptance checks are pending.
- Completed 13 of 18 tasks. Milestone A is complete.
- Tasks 11, 12 and 14 await the live checks below.
- Task 17 has a Docker image definition, Render Blueprint and [deployment guide](DEPLOYMENT.md). Hosted deployment is pending.

## Completed tasks

- Task 01 set up the React, Vite, Tailwind and Express project on Node.js 24. The production server serves the compiled client and provides `GET /api/health`.
- Task 02 added Zod configuration validation, versioned SQLite migrations, and persistent storage directories. The database uses write-ahead logging and enforces foreign keys.
- Task 03 added invitation token generation, guest sessions, the event API, availability flags, and a Romanian closed page.
- Task 04 added the Romanian guest homepage, local fonts, shared layout and control styles, and entry pages for uploads, gallery and guestbook.
- Task 05 added the upload form with file and camera pickers, size checks from the event configuration, selection retry and removal, optional name and message, and the gallery notice. The file row can display transfer progress and retry when Task 06 connects the upload service.
- Task 06 connected the form to local storage using tus. Transfers resume in the open form and allow at most two simultaneous files per guest. Retrying preserves the submission and file IDs. Verified originals are kept privately under `DATA_DIRECTORY/uploads` by media ID.
- Task 07 added a persistent preview queue with one worker, restart recovery, WebP photo previews and thumbnails, and MP4 video previews. Invalid inputs are excluded from preview publication. Processing preserves the original files.
- Task 08 added the live guest gallery, pagination, lazy thumbnails, and a full-screen photo and video viewer. Gallery and preview requests check guest access and media visibility.
- Task 09 added private standalone messages with optional names, shared note fields for media submissions, and a Romanian confirmation screen. Pausing media uploads still allows standalone messages.
- Task 10 added the Romanian admin entry page, Google authorization code flow with PKCE and one-time state, verified email allowlisting, independent SQLite sessions, CSRF checks and logout. Google responses were simulated in tests.

- Task 13 added the protected Romanian dashboard, event controls, Drive storage and job summaries, paginated private messages, and media moderation. Hidden files stay available to administrators.

- Task 15 added per-session request limits, disk and Drive admission checks, private file protections, safe request errors, tighter processing limits, automated restart recovery, 24-hour cleanup and administrator retries.

- Task 16 covered all 15 automated scenarios in the plan. Playwright now isolates browser storage and runs an integrated invitation, upload and moderation journey with only Google identity mocked. Regression tests also verify oriented HEIC previews, the exact video size limit and interrupted transfer recovery across a restart.

## Task 11 in progress

The first administrator can grant offline Drive access in a separate consent flow. The archive worker uses persisted Drive IDs, private folders, encrypted refresh credentials, independent retries, size and checksum checks, and cleanup gated on successful preview processing. Local mode keeps original files.

## Tasks 12 and 14 in progress

- The Sheets worker syncs one literal-text row per submission and fills in original links after Drive verification. Fake Google clients exercise creation, retries, privacy and deduplication.
- The admin QR panel supports PNG, SVG and an A5 print layout. Both image formats were decoded in tests. Chromium produced a single A5 test page. Print the permanent production sign and scan it on iPhone and Android before closing Task 14.

## Homepage redesign

The guest homepage now shows a central invitation and up to 12 recent gallery previews. It uses the gallery viewer and the same 15-second polling interval while visible. On small screens or with fewer than four items, the invitation comes first and the album follows. No sample gallery items are included in the app.

## Latest test results

- Task 17 passed the local Docker check with networking disabled. A HEIC and MP4 produced gallery previews. After container replacement and restart, SQLite integrity passed and the media digest and pending job IDs matched (two archive jobs and one Sheets job). The Render Blueprint passed schema validation. Live deployment and Google refresh remain unverified.

- Lint, typecheck and production build passed.
- All 35 unit and integration tests passed, including simulated Drive consent, lost response recovery, metadata mismatches, private folder checks and cleanup.
- All 13 Chromium tests passed, including live homepage updates, viewing media, gallery pause, and layout checks from 320 to 1440 pixels.

## Outstanding issues

Live Google sign-in, Drive quota, archival and Sheets synchronization are unverified. The environment lacks app OAuth credentials and owner consent. Follow the administrator sign-in instructions in README.md with a configured OAuth client and real test accounts. The couple portrait is illustrative. Replace public/wedding-garden.webp with the chosen portrait before launch.

## Required external configuration

- Wedding names and date in the deployed environment
- Google Cloud OAuth credentials, callback URL, administrator emails and Google Drive connection
- Render hosting and production URL

## Next implementation step

After Google consent, run `npm run verify:drive` and the Task 11 live acceptance check in README.md before checking it off in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Verify the Sheets export and physical QR sign using README.md. For Task 17, review hosting costs and deploy the reviewed work branch with a fresh disk. Verify the live restart and Google refresh checks in [DEPLOYMENT.md](DEPLOYMENT.md) before marking it complete.
