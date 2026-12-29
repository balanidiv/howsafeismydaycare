-- Keep only the last scheduled check. Never store addresses or provider responses here.
CREATE TABLE alert_health (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  checked_at timestamptz NOT NULL DEFAULT now(),
  worker_configured boolean NOT NULL,
  import_ok boolean NOT NULL,
  delivery_ok boolean NOT NULL
);
