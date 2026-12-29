-- Legacy email records retain their billing and watchlists. Link them only after
-- an explicit ownership review, never by matching an untrusted email parameter.
ALTER TABLE subscribers ADD COLUMN clerk_user_id text UNIQUE;
