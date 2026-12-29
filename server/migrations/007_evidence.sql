ALTER TABLE facilities ADD COLUMN community jsonb NOT NULL DEFAULT '[]'::jsonb;
