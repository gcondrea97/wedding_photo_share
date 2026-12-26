export const migrations = [
  {
    version: 1,
    sql: `
      CREATE TABLE submissions (
        id TEXT PRIMARY KEY NOT NULL,
        guest_name TEXT CHECK (length(guest_name) <= 100),
        message TEXT CHECK (length(message) <= 2000),
        created_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE media (
        id TEXT PRIMARY KEY NOT NULL,
        submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
        size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
        original_name TEXT NOT NULL,
        processing_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (processing_status IN ('pending', 'ready', 'rejected', 'failed')),
        archive_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (archive_status IN ('pending', 'archived', 'failed')),
        drive_file_id TEXT UNIQUE,
        preview_path TEXT,
        thumbnail_path TEXT,
        hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
        created_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX media_submission ON media(submission_id);

      CREATE TABLE upload_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
        guest_session_id TEXT NOT NULL,
        expected_size_bytes INTEGER NOT NULL CHECK (expected_size_bytes > 0),
        expires_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX upload_sessions_expiration ON upload_sessions(expires_at);

      CREATE TABLE jobs (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        media_id TEXT REFERENCES media(id) ON DELETE CASCADE,
        submission_id TEXT REFERENCES submissions(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'running', 'completed', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        next_attempt_at TEXT NOT NULL,
        last_error TEXT,
        CHECK ((media_id IS NOT NULL) != (submission_id IS NOT NULL))
      ) STRICT;
      CREATE INDEX jobs_due ON jobs(status, next_attempt_at);

      CREATE TABLE settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        uploads_enabled INTEGER NOT NULL DEFAULT 1 CHECK (uploads_enabled IN (0, 1)),
        gallery_enabled INTEGER NOT NULL DEFAULT 1 CHECK (gallery_enabled IN (0, 1)),
        couple_names TEXT,
        wedding_date TEXT,
        welcome_message TEXT
      ) STRICT;
      INSERT INTO settings (id) VALUES (1);

      CREATE TABLE admin_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        email TEXT NOT NULL,
        expires_at TEXT NOT NULL
      ) STRICT;

      CREATE TABLE google_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        encrypted_refresh_token BLOB NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE guest_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        token_digest TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX guest_sessions_expiration ON guest_sessions(expires_at);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE submissions ADD COLUMN guest_session_id TEXT;
      ALTER TABLE submissions ADD COLUMN request_hash TEXT;
      ALTER TABLE upload_sessions ADD COLUMN original_name TEXT;
      ALTER TABLE upload_sessions ADD COLUMN kind TEXT CHECK (kind IN ('photo', 'video'));
      ALTER TABLE upload_sessions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'received', 'rejected'));
      CREATE INDEX uploads_by_submission ON upload_sessions(submission_id);
    `,
  },
  {
    version: 4,
    sql: `
      CREATE UNIQUE INDEX jobs_one_preview_per_media ON jobs(media_id) WHERE kind = 'preview';
      INSERT INTO jobs (id, kind, media_id, next_attempt_at)
      SELECT id, 'preview', id, created_at FROM media WHERE processing_status = 'pending';
    `,
  },
  {
    version: 5,
    sql: `
      CREATE INDEX media_visible_gallery ON media(created_at DESC, id DESC)
      WHERE processing_status = 'ready' AND hidden = 0 AND preview_path IS NOT NULL AND thumbnail_path IS NOT NULL;
    `,
  },
  {
    version: 6,
    sql: `
      CREATE TABLE admin_login_attempts (
        state TEXT PRIMARY KEY NOT NULL,
        challenge TEXT NOT NULL,
        expires_at TEXT NOT NULL
      ) STRICT;
      CREATE INDEX admin_login_expiration ON admin_login_attempts(expires_at);
      CREATE INDEX admin_session_expiration ON admin_sessions(expires_at);
    `,
  },
  {
    version: 7,
    sql: `
      ALTER TABLE admin_login_attempts ADD COLUMN drive_session TEXT;
      CREATE TABLE drive_folders (
        name TEXT PRIMARY KEY NOT NULL,
        drive_id TEXT NOT NULL UNIQUE,
        confirmed INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE UNIQUE INDEX jobs_one_archive_per_media ON jobs(media_id) WHERE kind = 'archive';
      CREATE INDEX media_cleanup ON media(archive_status, processing_status);
      ALTER TABLE media ADD COLUMN original_removed INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 8,
    sql: `
      CREATE UNIQUE INDEX jobs_one_sheet_row ON jobs(submission_id) WHERE kind='sheet';
      CREATE TABLE guestbook_sheet (
        id INTEGER PRIMARY KEY CHECK(id=1),
        spreadsheet_id TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 9,
    sql: `
      ALTER TABLE upload_sessions ADD COLUMN cleaned INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX pending_uploads ON upload_sessions(expires_at) WHERE status='pending';
    `,
  },
  {
    version: 10,
    sql: `
      CREATE TABLE transfer (
        id INTEGER PRIMARY KEY CHECK(id=1),
        state TEXT NOT NULL CHECK(state IN ('idle','running','paused','complete','error')),
        reason TEXT
      ) STRICT;
      INSERT INTO transfer(id,state) VALUES(1,'idle');
      CREATE TABLE drive_reports (name TEXT PRIMARY KEY, drive_id TEXT NOT NULL UNIQUE) STRICT;
    `,
  },
] as const;
