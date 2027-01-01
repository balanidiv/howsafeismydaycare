-- Legacy sends and SMS have no Resend receipt. Keep addresses and message bodies
-- out of the delivery history. A changed mailbox must not inherit a prior block.
ALTER TABLE email_log
  ADD COLUMN resend_id text UNIQUE,
  ADD COLUMN recipient_hash bytea;

ALTER TABLE subscribers
  ADD COLUMN pending_email_started_at timestamptz,
  ADD COLUMN pending_email_attempts smallint NOT NULL DEFAULT 0;
ALTER TABLE alert_health ADD COLUMN resend_retry_at timestamptz;

CREATE INDEX email_log_recipient ON email_log (recipient_hash, resend_id)
  WHERE resend_id IS NOT NULL;
CREATE INDEX email_log_last_digest ON email_log (subscriber_id, sent_at DESC)
  WHERE kind='digest';

-- A signed event can arrive before the worker commits its receipt. Matching on
-- the provider ID later also makes delivery and complaint order irrelevant.
CREATE TABLE resend_events (
  event_id text PRIMARY KEY,
  resend_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('delivered', 'bounced', 'complained', 'suppressed', 'failed')),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (resend_id, kind)
);
CREATE INDEX resend_events_received ON resend_events (received_at);

CREATE FUNCTION email_blocked(address text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM email_log l JOIN resend_events e USING (resend_id)
    WHERE l.recipient_hash=sha256(convert_to(lower(btrim(address)), 'UTF8'))
      AND l.kind='digest' AND e.kind IN ('bounced','complained','suppressed')
  )
$$;
