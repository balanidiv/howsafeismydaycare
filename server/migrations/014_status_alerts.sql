-- NULL keeps existing accounts on violation-only email. An opt-in starts
-- after the last published event without advancing any follow's watermark.
ALTER TABLE subscribers ADD COLUMN status_alerts_since bigint;
ALTER TABLE refresh_runs ADD COLUMN operation_revision bigint;

CREATE INDEX diff_events_status_delivery
  ON diff_events (operation_number, id) WHERE alertable AND event_type='license_status_changed';
