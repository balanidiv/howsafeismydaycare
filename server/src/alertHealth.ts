import type pg from "pg";
import { accountsConfigured, alertsConfigured } from "./config.js";
import type { RefreshResult } from "./refresh.js";

export async function recordCheck(
  db: pg.PoolClient,
  result: RefreshResult | null,
  env: NodeJS.ProcessEnv = process.env,
) {
  const configured = Boolean(alertsConfigured(env) && (env.CLERK_SECRET_KEY || env.CLERK_INSTANCE_ID) && env.PUBLIC_BASE_URL);
  const alerts = result?.alerts;
  const delivered = Boolean(alerts && !alerts.skipped && alerts.failed === 0 && alerts.queued === 0);
  await db.query(
    `INSERT INTO alert_health (worker_configured, import_ok, delivery_ok)
     VALUES ($1, $2, $3)
     ON CONFLICT (singleton) DO UPDATE SET checked_at=now(),
       worker_configured=excluded.worker_configured, import_ok=excluded.import_ok,
       delivery_ok=excluded.delivery_ok`,
    [configured, result !== null, delivered],
  );
}

// Warn before PostgreSQL exhausts the volume. The database and its write-ahead
// log account for most of the disk. Leave room for other files and temporary work.
async function storageCheck(db: pg.Pool, threshold?: string) {
  if (!threshold) return {};
  if (!/^[1-9]\d{0,7}$/.test(threshold)) return { storage: false };
  try {
    const result = await db.query(
      `SELECT pg_database_size(current_database()) +
        COALESCE((SELECT sum(size) FROM pg_ls_waldir()),0) < $1::bigint * 1000000 AS ok`,
      [threshold],
    );
    return { storage: result.rows[0].ok === true };
  } catch {
    // A lost monitoring permission should fail the check, never the refresh.
    return { storage: false };
  }
}

export async function alertHealth(db: pg.Pool, env: NodeJS.ProcessEnv) {
  const { rows } = await db.query(`
    SELECT worker_configured, import_ok, delivery_ok,
      checked_at > now() - interval '45 minutes' AS recent,
      NOT EXISTS (SELECT 1 FROM record_reports WHERE notified_at IS NULL
        AND reported_on < (now() AT TIME ZONE 'UTC')::date - 1) AS reports,
      EXISTS (SELECT 1 FROM refresh_runs WHERE full_snapshot AND status='ok'
        AND facilities_seen > 0 AND inspections_seen > 0 AND violations_seen > 0
        AND finished_at > now() - interval '36 hours') AS fresh
    FROM alert_health`);
  const last = rows[0];
  const checks = {
    accounts: accountsConfigured(env),
    worker: Boolean(last?.worker_configured && last.recent),
    imports: Boolean(last?.import_ok && last.fresh),
    delivery: Boolean(last?.delivery_ok && last.recent),
    reports: Boolean(last?.reports),
    ...await storageCheck(db, env.DATABASE_ALERT_MB),
  };
  // Count only receipts from this deployment. Report booleans, never addresses,
  // subscriber counts or provider identifiers, on the public readiness endpoint.
  const configured = Boolean(env.RESEND_WEBHOOK_SECRET && env.ALERTS_FROM);
  const provider = { configured, failed: false, suppressed: false, unconfirmed: false };
  if (configured) {
    const outcomes = await db.query(`
      SELECT
        EXISTS (SELECT 1 FROM resend_events e JOIN email_log l USING (resend_id)
          WHERE l.kind='digest' AND e.kind='failed' AND e.received_at > now()-interval '24 hours') AS failed,
        EXISTS (SELECT 1 FROM resend_events e JOIN email_log l USING (resend_id)
          WHERE l.kind='digest' AND e.kind IN ('bounced','complained','suppressed')
            AND e.received_at > now()-interval '24 hours') AS suppressed,
        EXISTS (SELECT 1 FROM email_log l WHERE l.kind='digest' AND l.resend_id IS NOT NULL
          AND l.sent_at BETWEEN now()-interval '24 hours' AND now()-interval '45 minutes'
          AND NOT EXISTS (SELECT 1 FROM resend_events e WHERE e.resend_id=l.resend_id)) AS unconfirmed`);
    Object.assign(provider, outcomes.rows[0]);
  }
  const needsReceipts = env.RAILWAY_ENVIRONMENT_NAME === "production";
  const ready = Object.values(checks).every(Boolean) && (!needsReceipts || configured)
    && !provider.failed && !provider.unconfirmed;
  return { ready, checks, provider };
}
