# Wedding Photo Share — Progress

## Current status

- 14 of 18 tasks complete under the revised home deployment plan. Tasks 11, 14, 17 and 18 have live acceptance checks outstanding.
- The primary target is Ubuntu Server with Docker Compose and Cloudflare Tunnel. See [the installation guide](UBUNTU.md). Render is a legacy alternative for a different disk.
- Local password login works independently of Google. Local collection retains originals, shows disk and backup status and exports private CSV. Never change the laptop storage provider to google.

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

## Manual transfers and guestbook

- Task 11 supports optional Drive authorization, explicit start, pause at file boundaries, restart recovery, quota checks, integrity verification and subsequent syncs. Consent alone does not queue uploads. The live owner and destination checks are pending.
- Task 12 uses local SQLite with CSV downloads and Drive reports. The automatic Sheets worker is confined to the legacy Google profile.

## Task 14 in progress

- The admin QR panel supports PNG, SVG and an A5 print layout. Both image formats were decoded in tests. Chromium produced a single A5 test page. Print the permanent production sign and scan it on iPhone and Android before closing Task 14.

## Homepage redesign

The guest homepage now shows a central invitation and up to 12 recent gallery previews. It uses the gallery viewer and the same 15-second polling interval while visible. On small screens or with fewer than four items, the invitation comes first and the album follows. No sample gallery items are included in the app.

## Latest test results

- Production build, typecheck, lint, Compose configuration with temporary empty env files and systemd schedule parsing passed.
- 41 unit and integration tests passed. These include 50 concurrent sessions resuming small HEIC submissions, simulated private Drive transfers, local login, quota and pause checks, and incremental SQLite/media restore on a separate temporary filesystem.
- 14 Chromium tests passed with one worker and a 75-second limit. A first run while Docker was building exceeded 30 seconds in the gallery layout test.
- The network-isolated Docker check uploaded HEIC and MP4, replaced the container, logged in with a local password, and compared SQLite integrity and media checksums after restart. No Google jobs were generated.

## Outstanding issues and next step

Deploy the reviewed branch on the laptop, set the private event details and password, mount the external disk and test the backup timer and recovery. Confirm HTTPS through the permanent tunnel and scan a physical QR using real phones. Rehearse on actual hardware with large videos, slow connections, reboot and power interruptions. Authorize the real Drive account only when ready for a copy. Verify a second transfer against the private destination. No hosted deployment, physical disk or real Google access was exercised here.
