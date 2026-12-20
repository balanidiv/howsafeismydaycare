ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS last_event_id BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'subscribers'
      AND column_name = 'last_event_id'
  ) THEN
    UPDATE subscriptions s
    SET last_event_id = COALESCE(sub.last_event_id, 0)
    FROM subscribers sub
    WHERE sub.id = s.subscriber_id;
    ALTER TABLE subscribers DROP COLUMN last_event_id;
  END IF;
END $$;

DROP TABLE IF EXISTS alert_queue;
