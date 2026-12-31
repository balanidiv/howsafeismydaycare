-- Zero keeps existing unsubscribe links valid. The event IDs freeze a retry
-- without storing a recipient, message body or unsubscribe link in the queue.
ALTER TABLE subscribers
  ADD COLUMN unsubscribe_version integer NOT NULL DEFAULT 0,
  ADD COLUMN pending_email_ids bigint[];
