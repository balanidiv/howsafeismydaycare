-- Anonymous record flags only. Do not accept or retain free text or contact details.
CREATE TABLE record_reports (
  id BIGSERIAL PRIMARY KEY,
  operation_number TEXT NOT NULL,
  topic TEXT NOT NULL,
  reported_on DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  notified_at TIMESTAMPTZ,
  UNIQUE (operation_number, topic, reported_on)
);
