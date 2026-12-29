ALTER TABLE subscribers
  ADD COLUMN stripe_customer_id text UNIQUE,
  ADD COLUMN checkout_session_id text,
  ADD COLUMN paid_until timestamptz,
  ADD COLUMN delivery text NOT NULL DEFAULT 'email' CHECK (delivery IN ('email','sms','paused')),
  ADD COLUMN phone text UNIQUE,
  ADD COLUMN sms_consent_at timestamptz,
  ADD COLUMN sms_consent_version text,
  ADD COLUMN sms_stopped_at timestamptz,
  ADD COLUMN pending_phone text,
  ADD COLUMN verification_sid text,
  ADD COLUMN verify_until timestamptz,
  ADD CONSTRAINT verified_delivery CHECK (delivery <> 'sms' OR
    (phone IS NOT NULL AND sms_consent_at IS NOT NULL AND sms_stopped_at IS NULL));

CREATE TABLE alert_sessions (
  token_hash text PRIMARY KEY,
  subscriber_id bigint NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX alert_sessions_expiry ON alert_sessions(expires_at);
ALTER TABLE pending_subscriptions ADD COLUMN sign_in boolean NOT NULL DEFAULT false;
CREATE TABLE sms_attempts (
  subscriber_id bigint NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  phone_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sms_attempts_time ON sms_attempts(created_at);
