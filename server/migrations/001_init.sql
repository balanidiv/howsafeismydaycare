-- Texas HHSC snapshot. Rows are never deleted; mark removed_from_source instead.

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS facilities (
  id BIGSERIAL PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'TX',
  operation_id TEXT NOT NULL,
  operation_number TEXT NOT NULL,
  operation_name TEXT,
  operation_type TEXT,
  operation_status TEXT,
  temporarily_closed TEXT,
  address_line TEXT,
  location_address TEXT,
  city TEXT,
  county TEXT,
  zipcode TEXT,
  phone_number TEXT,
  total_capacity TEXT,
  licensed_to_serve_ages TEXT,
  hours_of_operation TEXT,
  days_of_operation TEXT,
  type_of_issuance TEXT,
  issuance_date TEXT,
  adverse_action TEXT,
  corrective_action TEXT,
  website_address TEXT,
  source_url TEXT,
  raw JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_from_source BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (state, operation_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS facilities_state_operation_number_idx
  ON facilities (state, operation_number);
CREATE INDEX IF NOT EXISTS facilities_city_idx ON facilities (upper(city));
CREATE INDEX IF NOT EXISTS facilities_zip_idx ON facilities (zipcode);
CREATE INDEX IF NOT EXISTS facilities_name_idx ON facilities (upper(operation_name));
CREATE INDEX IF NOT EXISTS facilities_type_idx ON facilities (operation_type);

CREATE TABLE IF NOT EXISTS inspections (
  id BIGSERIAL PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'TX',
  activity_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  activity_date TEXT,
  activity_type TEXT,
  violation_found TEXT,
  raw JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_from_source BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (state, activity_id)
);

CREATE INDEX IF NOT EXISTS inspections_operation_id_idx ON inspections (operation_id);
CREATE INDEX IF NOT EXISTS inspections_activity_date_idx ON inspections (activity_date);

CREATE TABLE IF NOT EXISTS violations (
  id BIGSERIAL PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'TX',
  non_compliance_id TEXT NOT NULL,
  activity_id TEXT,
  operation_id TEXT NOT NULL,
  standard_risk_level TEXT,
  standard_number_description TEXT,
  narrative TEXT,
  corrected_at_inspection TEXT,
  corrected_date TEXT,
  date_correction_verified TEXT,
  raw JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_from_source BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (state, non_compliance_id)
);

CREATE INDEX IF NOT EXISTS violations_operation_id_idx ON violations (operation_id);
CREATE INDEX IF NOT EXISTS violations_risk_idx ON violations (standard_risk_level);
CREATE INDEX IF NOT EXISTS violations_activity_id_idx ON violations (activity_id);

CREATE TABLE IF NOT EXISTS refresh_runs (
  id BIGSERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running',
  filter_city TEXT,
  facilities_seen INTEGER NOT NULL DEFAULT 0,
  inspections_seen INTEGER NOT NULL DEFAULT 0,
  violations_seen INTEGER NOT NULL DEFAULT 0,
  events_written INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS diff_events (
  id BIGSERIAL PRIMARY KEY,
  refresh_run_id BIGINT REFERENCES refresh_runs(id),
  event_type TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'TX',
  operation_id TEXT,
  operation_number TEXT,
  source_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_type, source_key, content_hash)
);

CREATE INDEX IF NOT EXISTS diff_events_created_idx ON diff_events (created_at);
CREATE INDEX IF NOT EXISTS diff_events_operation_idx ON diff_events (operation_id);

CREATE TABLE IF NOT EXISTS subscribers (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  confirm_token_hash TEXT,
  unsubscribe_token_hash TEXT NOT NULL,
  confirmed_at TIMESTAMPTZ,
  unsubscribed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGSERIAL PRIMARY KEY,
  subscriber_id BIGINT NOT NULL REFERENCES subscribers(id),
  operation_number TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subscriber_id, operation_number)
);

CREATE TABLE IF NOT EXISTS alert_queue (
  id BIGSERIAL PRIMARY KEY,
  subscriber_id BIGINT NOT NULL REFERENCES subscribers(id),
  digest_date DATE NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  UNIQUE (subscriber_id, digest_date)
);

CREATE TABLE IF NOT EXISTS email_log (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  subscriber_id BIGINT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_log_sent_idx ON email_log (sent_at);
