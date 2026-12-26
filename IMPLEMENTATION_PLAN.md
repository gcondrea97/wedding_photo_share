# Wedding Photo Share — Implementation Guide

Use this guide to build the application one task at a time. Each task has a completion check so a new coding session can pick up where the previous one ended.

## 1. Instructions for the coding agent

1. Read this guide and inspect the existing repository before starting.
2. Implement only the first incomplete task unless explicitly instructed otherwise.
3. Keep the technology choices and product requirements defined here.
4. Keep each task small and independently testable.
5. Run the required checks before marking a task complete.
6. Change the task's `[ ]` to `[x]` in this document when its acceptance criteria pass.
7. Update `PROGRESS.md` after each task with completed work, test results, outstanding issues and the next task.
8. Never commit credentials, uploaded photos, databases or personal information.
9. Use local development substitutes when external credentials are unavailable.
10. Mark an external integration verified only after testing it against the real service.

Avoid adding frameworks, microservices or infrastructure unless a documented technical limitation requires them.

## 2. Product requirements

Build a mobile-first wedding website where guests scan a QR code and share memories with the couple.

| Requirement | Decision |
|---|---|
| Application type | Responsive web application |
| Language | Romanian |
| Expected guests | 100–250 |
| Guest authentication | No account or app install required |
| Guest access | Random, unguessable QR link |
| Photos | Original quality, maximum 30 MB each |
| Videos | Maximum 60 seconds and 200 MB each |
| Guest name | Optional |
| Guestbook message | Optional, including standalone messages |
| Gallery | Automatically publish processed media previews |
| Guestbook visibility | Couple only |
| Original files | Private Google Drive |
| Administration | Google sign-in |
| Guest access expiration | 30 days after the wedding |
| Design | Elegant and minimal with baby blue, gold accents and white backgrounds |
| Hosting | Render with persistent storage |

### Guest journey

```mermaid
flowchart TD
    A[Scan QR code] --> B[Wedding homepage]
    B --> C[Upload photos and videos]
    B --> D[Browse gallery]
    B --> E[Leave a message]
    C --> F[Select files]
    F --> G[Optional name and message]
    G --> H[Upload progress]
    H --> I[Thank-you screen]
    E --> I
    I --> D
```

### Guest-facing screens

| Screen | Main content |
|---|---|
| Homepage | Couple's names, wedding date and welcome message |
| Upload | File picker, selected files, name, message and progress |
| Gallery | Responsive media grid and full-screen viewer |
| Guestbook | Optional name and message form |
| Success | Confirmation and return buttons |
| Closed | Thank-you message after access expires |

Use this Romanian copy for the initial interface.

- **Împărtășește amintirile tale cu noi**
- **Încarcă fotografii și videoclipuri**
- **Vezi galeria**
- **Lasă-ne un mesaj**
- **Numele tău (opțional)**
- **Mesajul tău (opțional)**
- **Mulțumim pentru amintiri!**

Before submission, tell guests that anyone with the wedding link can see their photos and videos. Names and messages remain private to the couple.

## 3. Technical architecture

### Technology choices

| Component | Technology |
|---|---|
| Runtime | Node.js 24 |
| Language | TypeScript with strict mode |
| Package manager | npm |
| Frontend | React, Vite, Tailwind CSS |
| Routing | React Router |
| Backend | Express |
| Database | SQLite using `node:sqlite` |
| Validation | Zod |
| Resumable uploads | `tus-js-client`, `@tus/server`, `@tus/file-store` |
| Image processing | Sharp and libheif |
| Video processing | FFmpeg and FFprobe |
| Google integration | `googleapis` |
| QR generation | `qrcode` |
| Automated testing | Vitest, Supertest, Playwright |
| Deployment | Docker on Render |

Use one repository, one npm project, one backend service and one persistent disk. Run background processing through a durable SQLite job queue within the backend service.

### Planned repository structure

```text
wedding_photo_share/
├── src/
│   ├── client/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── hooks/
│   │   ├── services/
│   │   └── styles/
│   ├── server/
│   │   ├── config/
│   │   ├── database/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── storage/
│   │   └── workers/
│   └── shared/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
├── public/
├── .env.example
├── .gitignore
├── Dockerfile
├── package.json
├── IMPLEMENTATION_PLAN.md
├── PROGRESS.md
└── README.md
```

### Development commands

Create and maintain these commands starting with Task 01.

| Command | Purpose |
|---|---|
| `npm install` | Install dependencies |
| `npm run dev` | Start frontend and backend |
| `npm run build` | Create production build |
| `npm start` | Start production server |
| `npm run typecheck` | Check TypeScript |
| `npm run lint` | Check code quality |
| `npm test` | Run unit and integration tests |
| `npm run test:e2e` | Run browser tests |

Vite should proxy `/api` requests to Express during development. Express should serve the compiled frontend in production.

### Configuration

Create `.env.example` with these variables and safe placeholders.

```dotenv
NODE_ENV=development
PORT=3000
APP_URL=http://localhost:5173

COUPLE_NAMES=
WEDDING_DATE=
WEDDING_TIMEZONE=Europe/Bucharest
WELCOME_MESSAGE=
EVENT_TOKEN=
ACCESS_DAYS_AFTER_WEDDING=30

STORAGE_PROVIDER=local
DATA_DIRECTORY=./data

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
GOOGLE_DRIVE_FOLDER_ID=
GOOGLE_SHEET_ID=

ADMIN_EMAILS=
SESSION_SECRET=
TOKEN_ENCRYPTION_KEY=

MAX_PHOTO_MB=30
MAX_VIDEO_MB=200
MAX_VIDEO_SECONDS=60
```

Use local storage during development. Production must require valid Google credentials and a configured event token.

## 4. Data and API contracts

### Database tables

Create versioned migrations for the following tables.

| Table | Responsibility |
|---|---|
| `submissions` | Guest name, message, submission identifier and creation time |
| `media` | File identity, submission association, type, size, processing and archive status, Drive identifier, preview location and visibility |
| `upload_sessions` | Resumable upload ownership, expected size and expiration |
| `jobs` | Background operations, retry count, next attempt and error details |
| `settings` | Upload availability, gallery availability and event configuration |
| `admin_sessions` | Authenticated administrator sessions |
| `google_credentials` | Encrypted Google OAuth refresh credentials |

Use UUIDs for application identifiers and UTC timestamps for stored dates. A submission can contain multiple files. A submission without files must contain a message.

### Application routes

| Route | Purpose |
|---|---|
| `/w/:eventToken` | Validate invitation and establish guest session |
| `/` | Guest homepage |
| `/upload` | Upload screen |
| `/gallery` | Media gallery |
| `/message` | Guestbook form |
| `/success` | Confirmation |
| `/closed` | Expired event |
| `/admin` | Protected dashboard |

After validating the invitation, establish a secure guest session and redirect to the homepage. Require the guest session on all guest API routes.

### Backend endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Service health |
| GET | `/api/event` | Public wedding configuration |
| POST | `/api/submissions` | Create a media submission or private standalone message |
| POST, HEAD, PATCH | `/api/uploads/*` | Create and resume uploads using tus |
| GET | `/api/submissions/:id/status` | Check the submitting guest's upload progress |
| GET | `/api/gallery` | Paginated visible media |
| GET | `/api/media/:id/thumbnail` | Serve an authorized thumbnail |
| GET | `/api/media/:id/preview` | Serve an authorized preview |
| GET | `/api/auth/google` | Start administrator login |
| GET | `/api/auth/google/callback` | Complete Google OAuth |
| GET | `/api/admin/session` | Read authenticated administrator email |
| POST | `/api/admin/drive/connect` | Start owner-only offline Drive consent |
| POST | `/api/auth/logout` | End administrator session |
| GET | `/api/admin/stats` | Counts, job state and event settings |
| GET | `/api/admin/storage` | Remaining Drive quota when connected |
| GET | `/api/admin/media/:id/:variant` | Protected preview or thumbnail, including hidden media |
| GET | `/api/admin/media` | List all media |
| GET | `/api/admin/messages` | Read private submissions |
| PATCH | `/api/admin/media/:id` | Hide or restore media |
| PATCH | `/api/admin/jobs/retry` | Retry transient processing or synchronization failures |
| PATCH | `/api/admin/settings` | Manage event availability |
| GET | `/api/admin/qr` | Generate QR code |

Keep private guest information out of gallery responses. Enforce all permissions on the server.

### Media processing

```mermaid
flowchart LR
    A[Upload] --> B[Temporary storage]
    B --> C[Validate file]
    C --> D[Processing queue]
    D --> E[Archive original in Drive]
    D --> F[Generate preview]
    E --> G[Verify archive]
    F --> H[Publish gallery preview]
    G --> I[Check both jobs completed]
    F --> I
    I --> J[Remove temporary original]
```

Track preview processing and archival separately. Keep the original available for retry if the Drive transfer fails. Delete the temporary original only after verifying the archive and completing preview processing.

## 5. Implementation tasks

Complete the tasks in numerical order.

### Phase 1 — Project foundation

- [x] **Task 01 — Initialize the project**

  - Create the npm project and directory structure.
  - Configure React, Vite, Express and TypeScript.
  - Configure Tailwind CSS, ESLint and Vitest.
  - Add the development commands.
  - Create `.gitignore`, `.env.example` and `PROGRESS.md`.
  - Add the health endpoint.

  **Done when** the frontend loads, the health endpoint returns HTTP 200, and the build, type check, lint and initial automated tests pass.

- [x] **Task 02 — Configuration and database**

  - Validate configuration through Zod.
  - Create SQLite initialization and migrations.
  - Implement the database tables.
  - Create persistent data directories.
  - Enable SQLite WAL mode and foreign keys.

  **Done when** the database initializes on a clean installation and restarting the server preserves existing records.

- [x] **Task 03 — Guest access**

  - Generate a secure random event token.
  - Implement the invitation route and guest session.
  - Protect guest endpoints.
  - Implement the wedding expiration calculation.
  - Add upload and gallery availability settings.

  **Done when** a valid invitation opens the application, invalid invitations are rejected, and an expired invitation displays the closed screen.

### Phase 2 — Guest interface

- [x] **Task 04 — Design system and homepage**

  Use these initial design tokens.

  | Element | Value |
  |---|---|
  | Background | `#FFFFFF` |
  | Primary text | `#21354A` |
  | Primary action | Baby blue `#B9D9F3` |
  | Gold accent | `#8C661F` |
  | Secondary background | Pale blue `#E7F2FC` |
  | Heading font | Cormorant Garamond |
  | Body font | Inter |
  | Button radius | 12px |
  | Minimum touch target | 48px |

  - Bundle fonts locally.
  - Create reusable buttons, inputs and page layouts.
  - Build the homepage with the three main actions.
  - Add loading, error and empty states.
  - Ensure readable contrast and mobile accessibility.

  **Done when** the homepage works at widths of 320px, 390px, 768px and 1440px without horizontal scrolling.

- [x] **Task 05 — Upload interface**

  - Implement multiple file selection.
  - Support the camera and photo library.
  - Display selected files and controls for removing them.
  - Add optional name and message fields.
  - Display the gallery visibility notice.
  - Validate file sizes before transfer.
  - Add individual progress bars and retry controls.

  **Done when** users can prepare a submission, remove selected files and understand validation errors in Romanian.

  Actual transfer, including live progress and transfer retry, is wired up in Task 06.

### Phase 3 — Working local application

- [x] **Task 06 — Local storage and resumable uploads**

  - Create a storage abstraction with a local implementation first.
  - Implement submission creation.
  - Integrate the tus upload protocol.
  - Limit concurrent uploads to two per guest.
  - Associate every upload with its submission and guest session.
  - Prevent duplicate submissions during retries.
  - Validate file contents and size on the server.
  - Store files outside the public directory.

  **Done when** a guest can upload multiple files locally and resume an interrupted transfer without creating a duplicate.

- [x] **Task 07 — Image and video processing**

  - Create a persistent background job queue.
  - Validate images using actual file contents.
  - Support JPEG, PNG, WebP and HEIC.
  - Use FFprobe to validate MOV and MP4 videos.
  - Reject videos longer than 60 seconds.
  - Generate 480px thumbnails and photo previews up to 1600px.
  - Generate H.264/AAC MP4 video previews up to 720p.
  - Remove location and identifying metadata from previews.
  - Preserve the original file unchanged.
  - Limit heavy processing to one job at a time initially.

  **Done when** supported files generate viewable photos or playable videos, invalid files are rejected and interrupted jobs recover after restart.

- [x] **Task 08 — Live gallery**

  - Implement paginated gallery retrieval.
  - Display 24 items per request.
  - Use a responsive image grid.
  - Add a full-screen photo and video viewer.
  - Lazy-load thumbnails.
  - Refresh the first page every 15 seconds while visible.
  - Exclude hidden, invalid and unfinished previews.

  **Done when** a photo uploaded from one browser appears in another browser automatically after processing.

- [x] **Task 09 — Private guestbook**

  - Implement standalone message submission.
  - Associate upload messages with their files.
  - Allow anonymous submissions.
  - Limit guest names to 100 characters and messages to 2,000 characters.
  - Store submissions privately in SQLite.
  - Create a Romanian success screen.

  **Done when** guests can submit messages with or without files and cannot retrieve another guest's message.

**Milestone A** requires the complete guest experience to work locally without Google credentials.

### Phase 4 — Google integration

- [x] **Task 10 — Administrator authentication** (tested locally with simulated Google responses, live verification pending)

  - Implement Google OAuth using the server-side authorization code flow.
  - Restrict access to verified addresses in `ADMIN_EMAILS`.
  - Use secure, HTTP-only production session cookies.
  - Validate OAuth state and protect administrative mutations against CSRF.
  - Provide logout functionality.
  - Keep administrator access available after the guest event closes.

  **Done when** authorized accounts can access the dashboard and unauthorized accounts are rejected.

- [ ] **Task 11 — Google Drive storage**

  - Implement the Google Drive storage provider.
  - Request the minimum Google Drive permissions needed for app-created files.
  - Connect the owner's personal Google account once with offline access.
  - Encrypt stored refresh credentials.
  - Create the private folder structure shown below. Task 12 supplies the Guestbook spreadsheet.
  - Upload original files with unique identifiers.
  - Verify stored file size and checksum when available.
  - Retry temporary Google API failures with exponential backoff.
  - Prevent duplicate Drive files during retries.
  - Remove temporary originals only after successful archival and completed preview processing.

  ```text
  Wedding Memories/
  ├── Photos/
  ├── Videos/
  └── Guestbook
  ```

  **Done when** real test files appear in the intended private Drive folder with original quality preserved, including after a simulated connection failure.

- [ ] **Task 12 — Google Sheets guestbook** (implemented, live verification pending)

  - Create a private Google spreadsheet in the wedding folder.
  - Add a row for each submission.
  - Include submission ID, timestamp, name, message and private Drive file links.
  - Write guest input as literal text to prevent spreadsheet formula execution.
  - Synchronize changes through the background queue.
  - Prevent duplicate rows during retries.

  **Done when** messages and associated media links appear in the private spreadsheet and synchronization recovers from temporary failures.

### Phase 5 — Couple's dashboard

- [x] **Task 13 — Dashboard and moderation** (local tests with simulated Google services)

  - Display total photographs, videos and guestbook submissions.
  - Show remaining Google Drive space and pending or failed background jobs.
  - Add media management and a private guestbook.
  - Add upload and gallery availability controls.
  - Allow administrators to hide and restore gallery items without deleting the original files.

  **Done when** administrators can manage the event and hidden previews immediately become inaccessible through guest endpoints.

- [ ] **Task 14 — QR code and printable sign** (implemented, printed device check pending)

  - Generate QR codes using the permanent production invitation URL.
  - Support PNG and SVG downloads.
  - Create an A5 printable sign using the wedding design.
  - Include the couple's names, wedding date and Romanian instructions.
  - Provide a print-specific stylesheet.

  Suggested sign text

  > **Ajută-ne să păstrăm fiecare amintire**
  >
  > Scanează codul QR și încarcă fotografiile și videoclipurile tale de la nuntă.
  >
  > Îți mulțumim că faci parte din povestea noastră!

  **Done when** the printed QR code can be scanned successfully using both iPhone and Android devices.

**Milestone B** requires the feature-complete application to be connected to Google Drive.

### Phase 6 — Reliability and deployment

- [x] **Task 15 — Security and recovery** (local tests with simulated Google capacity)

  - Add rate limiting suitable for guests sharing venue Wi-Fi.
  - Check available disk space and Drive capacity before accepting uploads.
  - Protect temporary files and original media.
  - Apply processing timeouts and resource limits.
  - Clean up abandoned incomplete uploads after 24 hours.
  - Preserve completed uploads awaiting archival.
  - Implement job retries and administrator-visible failures.
  - Prevent secrets, invitation tokens and private messages from appearing in logs.
  - Close guest access automatically after the configured expiration.

  **Done when** the application handles invalid files, exhausted storage, interrupted transfers and service restarts without losing accepted originals.

- [x] **Task 16 — Automated testing**

  Add automated tests covering these scenarios.

  | Scenario | Expected result |
  |---|---|
  | Valid QR invitation | Guest session established |
  | Invalid invitation | Access denied |
  | Multiple photo uploads | All files received once |
  | Interrupted upload | Transfer resumes |
  | HEIC photo | Correctly oriented preview |
  | Unsupported file | Rejected |
  | Oversized video | Rejected |
  | Standalone message | Saved privately |
  | Gallery response | No names or messages exposed |
  | Hidden media | Inaccessible to guests |
  | Unauthorized dashboard request | Access denied |
  | Google Drive outage | Original retained for retry |
  | Duplicate retry | No duplicate file or spreadsheet row |
  | Expired wedding | Guest access closed |
  | Server restart | Data and pending jobs preserved |

  Use temporary storage and mocked Google APIs for automated tests. Keep real Google integration tests separate.

  **Done when** all automated checks pass and Playwright completes the main guest and administrator journeys.

- [ ] **Task 17 — Docker and Render deployment**

  See [deployment and restart checks](DEPLOYMENT.md). Keep this task open until the hosted restart and live Google authorization checks pass.

  - Create a multi-stage Dockerfile.
  - Include FFmpeg, FFprobe, libheif and required image-processing dependencies.
  - Configure a persistent disk mounted at `/data`.
  - Configure production environment variables.
  - Serve the frontend and API from the same origin.
  - Configure health checks.
  - Document Google Cloud API activation, OAuth consent configuration and redirect URLs.
  - Verify that Google refresh authorization will remain usable throughout the wedding period.
  - Document database backup and recovery procedures.

  **Done when** the deployed application survives a restart and retains its media previews, database and background jobs.

- [ ] **Task 18 — Wedding rehearsal**

  - Test real iPhone and Android uploads.
  - Test HEIC, MOV, JPEG and MP4 files.
  - Simulate 50 concurrent guest uploads.
  - Test slower connections and interrupted Wi-Fi.
  - Verify the production Google Drive archive.
  - Confirm guestbook privacy.
  - Verify remaining storage and hosting bandwidth.
  - Test the printed QR code at realistic viewing distances.
  - Confirm that pausing and closing the event works.
  - Remove rehearsal submissions before the wedding.

  **Done when** every rehearsal check passes and the permanent production QR code is ready for printing.

## 6. Progress tracking

Create `PROGRESS.md` during Task 01 using this template.

```markdown
# Wedding Photo Share — Progress

## Current status

- Current phase: 1
- Completed tasks: 0/18
- Next task: 01
- Deployment status: Not deployed

## Completed tasks

None yet.

## Latest test results

No tests executed yet.

## Outstanding issues

None identified.

## Required external configuration

- Wedding names and date
- Google Cloud OAuth credentials
- Google Drive connection
- Administrator email addresses
- Render hosting
- Production URL

## Next implementation step

Complete Task 01 from IMPLEMENTATION_PLAN.md.
```

## 7. Prompt for future coding sessions

Use this prompt to resume development with GPT-5.5, GPT-6 or another coding agent.

```text
You are implementing the Wedding Photo Share application.

Read these files first.
1. IMPLEMENTATION_PLAN.md
2. PROGRESS.md, if it exists
3. README.md

Inspect the existing repository before making changes.

Find the first incomplete task in IMPLEMENTATION_PLAN.md.
Implement that task only.

Follow the architecture, requirements and technology choices
in the plan. Preserve all previously working functionality.

Do not skip acceptance criteria.
Do not invent credentials or mark untested integrations as working.

Run the relevant tests, build, lint and type checks.
Fix any failures introduced by your changes.

When the task is complete, do the following.
1. Mark its checkbox as completed.
2. Update PROGRESS.md.
3. Summarize changed files and test results.
4. Identify the next task.

If blocked, document the exact blocker and complete any
independent work within the current task.

Do not start the next task automatically.
```

## 8. Scope and assumptions

The initial release supports one wedding. Plan for about 100 GB of available Google Drive storage and a provisional hosting budget of €10–30 per month, subject to provider pricing and actual usage. Google Drive storage costs are separate.

Facial recognition, AI photo selection, likes, comments, multiple weddings and native mobile applications are deferred.
