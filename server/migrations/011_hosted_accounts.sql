-- Minimal, signed identity state. No OAuth credentials, session tokens or raw events.
CREATE TABLE clerk_identities (
  instance_id text NOT NULL,
  user_id text NOT NULL,
  verified_email text,
  changed_at bigint NOT NULL,
  deleted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (instance_id, user_id)
);

CREATE TABLE clerk_sessions (
  instance_id text NOT NULL,
  session_id text NOT NULL,
  user_id text NOT NULL,
  active boolean NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (instance_id, session_id)
);
CREATE INDEX clerk_sessions_expiry ON clerk_sessions(expires_at);

-- The public Checkout reference is unrelated to a user ID or email address.
ALTER TABLE subscribers ADD COLUMN checkout_reference text UNIQUE;
ALTER TABLE subscribers ADD COLUMN billing_open boolean NOT NULL DEFAULT false;
ALTER TABLE subscribers ADD COLUMN cancelling boolean NOT NULL DEFAULT false;

-- Keep only the fields needed to recompute access on retries and late events.
-- No card details, contact details, checkout URL or original event body.
CREATE TABLE plus_events (
  event_id text PRIMARY KEY,
  created bigint NOT NULL,
  subscription_id text,
  invoice_id text,
  payment_id text,
  fact jsonb NOT NULL
);
CREATE INDEX plus_events_subscription ON plus_events(subscription_id);
CREATE INDEX plus_events_invoice ON plus_events(invoice_id);
CREATE INDEX plus_events_payment ON plus_events(payment_id);
CREATE TABLE plus_subscriptions (
  subscription_id text PRIMARY KEY,
  subscriber_id bigint NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  customer_id text NOT NULL,
  paid_until timestamptz,
  billing_open boolean NOT NULL DEFAULT false,
  cancelling boolean NOT NULL DEFAULT false
);
CREATE INDEX plus_subscriptions_owner ON plus_subscriptions(subscriber_id);
CREATE INDEX plus_events_unreferenced ON plus_events ((fact->>'payer'))
  WHERE fact->>'kind'='checkout' AND fact->>'reference' IS NULL;
