-- Keep the successful-send cooldown separate from the short in-flight lock.
ALTER TABLE feedback_notification_settings ADD COLUMN test_lease TEXT;
ALTER TABLE feedback_notification_settings ADD COLUMN test_lease_until TEXT;
