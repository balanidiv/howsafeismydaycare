-- Older runs do not distinguish statewide from limited imports.
ALTER TABLE refresh_runs ADD COLUMN full_snapshot boolean NOT NULL DEFAULT false;
CREATE INDEX refresh_runs_statewide ON refresh_runs (finished_at DESC)
  WHERE full_snapshot AND status='ok';
