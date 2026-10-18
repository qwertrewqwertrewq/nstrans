CREATE TABLE feedback_inbox (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES feedback_comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('feedback','reply')),
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(comment_id,user_id)
);
CREATE INDEX feedback_inbox_owner ON feedback_inbox(user_id,read_at,created_at);
INSERT OR IGNORE INTO feedback_inbox(id,comment_id,user_id,kind,created_at)
SELECT 'legacy-'||id,comment_id,user_id,kind,created_at FROM feedback_notifications;
-- Remove the cancelled email feature, including stored addresses and tokens.
CREATE TABLE feedback_notification_settings_v2 (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bark_enabled INTEGER NOT NULL DEFAULT 0,
  bark_secret TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO feedback_notification_settings_v2(user_id,bark_enabled,bark_secret,updated_at)
SELECT user_id,bark_enabled,bark_secret,updated_at FROM feedback_notification_settings;
DROP TABLE feedback_notification_settings;
ALTER TABLE feedback_notification_settings_v2 RENAME TO feedback_notification_settings;
DELETE FROM feedback_notifications WHERE channel='email';
DROP TABLE feedback_email_verifications;
