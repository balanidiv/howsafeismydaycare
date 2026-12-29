ALTER TABLE refresh_runs ADD COLUMN violation_revision bigint;
CREATE INDEX IF NOT EXISTS diff_events_violation_delivery
  ON diff_events (operation_number,id) WHERE alertable AND event_type='new_violation';
