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

export async function alertHealth(db: pg.Pool, env: NodeJS.ProcessEnv) {
  const { rows } = await db.query(`
    SELECT worker_configured, import_ok, delivery_ok,
      checked_at > now() - interval '45 minutes' AS recent,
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
  };
  return { ready: Object.values(checks).every(Boolean), checks };
}
