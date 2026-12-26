# Wedding Photo Share — Progress

## Current status

- Current phase is 4.
- Completed 10 of 18 tasks. Milestone A is complete.
- Next task is 11, Google Drive storage.
- Deployment is pending.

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

## Latest test results

- Lint, typecheck and production build passed.
- All 16 unit and integration tests passed, including authorization, expiration, logout, state handling, secure cookies and guest privacy.
- All 9 Chromium tests passed, including admin setup and simulated session logout.

## Outstanding issues

Live Google sign-in is unverified. Follow the administrator sign-in instructions in README.md with a configured OAuth client and real test accounts. The latest visual mockup is separate from the implemented guest homepage.

## Required external configuration

- Wedding names and date in the deployed environment
- Google Cloud OAuth credentials, callback URL, administrator emails and Google Drive connection
- Render hosting and production URL

## Next implementation step

Task 11 from [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) adds private Google Drive storage. Verify archival against a real folder before marking it complete.
