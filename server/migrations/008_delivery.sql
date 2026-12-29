ALTER TABLE subscribers DROP CONSTRAINT subscribers_delivery_check,
  DROP CONSTRAINT verified_delivery,
  ADD CONSTRAINT subscribers_delivery_check CHECK (delivery IN ('email','sms','both','paused')),
  ADD CONSTRAINT verified_delivery CHECK (delivery NOT IN ('sms','both') OR
    (phone IS NOT NULL AND sms_consent_at IS NOT NULL AND sms_stopped_at IS NULL));

ALTER TABLE subscriptions ADD COLUMN sms_last_event_id bigint NOT NULL DEFAULT 0;
UPDATE subscriptions SET sms_last_event_id=last_event_id;
