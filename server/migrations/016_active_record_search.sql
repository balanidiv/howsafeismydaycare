-- Texas renumbers rows. Keep historical snapshots for reconciliation but
-- narrow directory and record reads to the current operation's active rows.
-- Include only the fields used to filter by grade, never names or narratives.
CREATE INDEX current_tx_visits_by_operation ON inspections(operation_id)
  INCLUDE (activity_id, activity_date, activity_type, violation_found)
  WHERE state='TX' AND NOT removed_from_source;
CREATE INDEX current_tx_findings_by_operation ON violations(operation_id)
  INCLUDE (activity_id, standard_risk_level, corrected_date, date_correction_verified)
  WHERE state='TX' AND NOT removed_from_source;
