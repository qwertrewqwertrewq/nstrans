CREATE TABLE feedback_threads (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE feedback_comments (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES feedback_threads(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  parent_id TEXT REFERENCES feedback_comments(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX feedback_comments_thread ON feedback_comments(thread_id,created_at,id);
CREATE INDEX feedback_comments_author ON feedback_comments(user_id,created_at);
CREATE INDEX feedback_threads_updated ON feedback_threads(updated_at);
CREATE TABLE feedback_notification_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bark_enabled INTEGER NOT NULL DEFAULT 0,
  bark_secret TEXT,
  email TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  email_enabled INTEGER NOT NULL DEFAULT 0,
  verification_hash TEXT,
  verification_expires TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE feedback_email_verifications (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX feedback_email_verification_rate ON feedback_email_verifications(user_id,created_at);
CREATE TABLE feedback_notifications (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES feedback_comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('bark','email')),
  kind TEXT NOT NULL CHECK(kind IN ('feedback','reply')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','failed','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  retry_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(comment_id,user_id,channel)
);
CREATE INDEX feedback_notifications_pending ON feedback_notifications(status,retry_at);
