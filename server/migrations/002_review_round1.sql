ALTER TABLE subscribers
  ADD COLUMN IF NOT EXISTS last_event_id BIGINT NOT NULL DEFAULT 0;

ALTER TABLE subscribers
  ALTER COLUMN unsubscribe_token_hash DROP NOT NULL;

ALTER TABLE diff_events
  ADD COLUMN IF NOT EXISTS alertable BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE alert_queue
  ADD COLUMN IF NOT EXISTS last_error TEXT;

CREATE TABLE IF NOT EXISTS pending_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  operation_number TEXT NOT NULL,
  confirm_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pending_subscriptions_email_created_idx
  ON pending_subscriptions (email, created_at);

CREATE INDEX IF NOT EXISTS diff_events_alertable_id_idx
  ON diff_events (alertable, id);
