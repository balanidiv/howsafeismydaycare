import { closePool, getPool, withClient } from "./db.js";
import { migrate } from "./migrate.js";
import {
  assertAlertSecrets,
  DATASETS,
  DAYCARE_TYPES,
  daycareTypeWhere,
  MARK_REMOVED_MIN_RATIO,
  REFRESH_LOCK,
  sodaDelayMs,
} from "./config.js";
import { paginateByIds, paginateSoda, type FetchLike, type SleepFn } from "./soda.js";
import { planFacilityRemoved } from "./diff.js";
import { insertEvents, markMissing, upsertFacilities, upsertInspections, upsertViolations } from "./upsert.js";
import { sendAlertDigest } from "./alerts.js";

export type RefreshOptions = {
  city?: string;
  operationLimit?: number;
  maxPages?: number;
  delayMs?: number;
  appToken?: string;
  fetchImpl?: FetchLike;
  sleep?: SleepFn;
  sendAlerts?: boolean;
  markRemoved?: boolean;
  retries?: number;
  timeoutMs?: number;
};

export type RefreshResult = {
  runId: number;
  facilities: number;
  inspections: number;
  violations: number;
  events: number;
  skipped?: boolean;
  reason?: string;
  alerts?: { skipped?: boolean; sent?: number; queued?: number; failed?: number; reason?: string };
};

export function pullLooksComplete(
  pulledCount: number,
  activeCount: number,
  ratio = MARK_REMOVED_MIN_RATIO
): boolean {
  if (activeCount <= 0) return true;
  return pulledCount >= activeCount * ratio;
}

function operationsWhere(city?: string): string {
  const type = daycareTypeWhere();
  if (city) {
    const safe = city.replace(/'/g, "''").toUpperCase();
    return `${type} AND upper(city)='${safe}'`;
  }
  return type;
}

function inOpSet(
  rows: Record<string, unknown>[],
  opSet: Set<string>
): Record<string, unknown>[] {
  return rows.filter((r) => opSet.has(String(r.operation_id || "")));
}

export async function refreshTexas(opts: RefreshOptions = {}): Promise<RefreshResult> {
  assertAlertSecrets();
  await migrate();
  const pool = getPool();
  const delayMs = opts.delayMs ?? sodaDelayMs();
  const appToken = opts.appToken ?? process.env.SODA_APP_TOKEN;
  const seenAt = new Date();
  const lockClient = await pool.connect();
  try {
    const locked = await lockClient.query("SELECT pg_try_advisory_lock($1) AS ok", [REFRESH_LOCK]);
    if (!locked.rows[0].ok) {
      console.warn("refresh already running; skipping");
      return {
        runId: 0,
        facilities: 0,
        inspections: 0,
        violations: 0,
        events: 0,
        skipped: true,
        reason: "locked",
      };
    }
    try {
      return await runRefresh(opts, pool, delayMs, appToken, seenAt);
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [REFRESH_LOCK]);
      } catch (err) {
        console.error("failed to release refresh lock", err);
      }
    }
  } finally {
    lockClient.release();
  }
}

async function runRefresh(
  opts: RefreshOptions,
  pool: ReturnType<typeof getPool>,
  delayMs: number,
  appToken: string | undefined,
  seenAt: Date
): Promise<RefreshResult> {
  const run = await pool.query(
    `INSERT INTO refresh_runs (status, filter_city) VALUES ('running', $1) RETURNING id`,
    [opts.city || null]
  );
  const runId = Number(run.rows[0].id);
  let events = 0;

  try {
    const priorOk = await pool.query(
      `SELECT 1 FROM refresh_runs WHERE status = 'ok' AND id <> $1 LIMIT 1`,
      [runId]
    );
    const alertable = (priorOk.rowCount ?? 0) > 0;

    let operations = await paginateSoda({
      dataset: DATASETS.operations,
      where: operationsWhere(opts.city),
      order: "operation_id",
      delayMs,
      appToken,
      fetchImpl: opts.fetchImpl,
      sleep: opts.sleep,
      maxPages: opts.maxPages,
      retries: opts.retries,
      timeoutMs: opts.timeoutMs,
    });
    if (opts.operationLimit) operations = operations.slice(0, opts.operationLimit);
    const opIds = operations.map((r) => String(r.operation_id || "")).filter(Boolean);
    const opSet = new Set(opIds);

    const relatedOpts = {
      delayMs,
      appToken,
      fetchImpl: opts.fetchImpl,
      sleep: opts.sleep,
      limit: 5000,
      retries: opts.retries,
      timeoutMs: opts.timeoutMs,
    };
    const wait = opts.sleep || ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    if (delayMs) await wait(delayMs);
    const activitiesRaw =
      opts.city || opts.operationLimit
        ? await paginateByIds({
            dataset: DATASETS.activities,
            ids: opIds,
            order: "activity_id",
            ...relatedOpts,
          })
        : await paginateSoda({
            dataset: DATASETS.activities,
            order: "activity_id",
            maxPages: opts.maxPages,
            ...relatedOpts,
          });
    if (delayMs) await wait(delayMs);
    const deficienciesRaw =
      opts.city || opts.operationLimit
        ? await paginateByIds({
            dataset: DATASETS.nonCompliance,
            ids: opIds,
            order: "non_compliance_id",
            ...relatedOpts,
          })
        : await paginateSoda({
            dataset: DATASETS.nonCompliance,
            order: "non_compliance_id",
            maxPages: opts.maxPages,
            ...relatedOpts,
          });

    const activities = inOpSet(activitiesRaw, opSet);
    const deficiencies = inOpSet(deficienciesRaw, opSet);

    const result = await withClient(async (client) => {
      const fac = await upsertFacilities(client, operations, runId, alertable);
      const insp = await upsertInspections(client, activities, runId, fac.numberByOpId, alertable);
      const viol = await upsertViolations(client, deficiencies, runId, fac.numberByOpId, alertable);
      let removedEvents = 0;
      if (opts.markRemoved !== false) {
        const partial = Boolean(opts.city || opts.operationLimit || opts.maxPages);
        const scoped = partial ? opIds : undefined;
        let skipRemove = false;
        if (!partial) {
          const typeParams = DAYCARE_TYPES.map((_, i) => `$${i + 1}`).join(",");
          const active = await client.query(
            `SELECT count(*)::int AS n FROM facilities
             WHERE removed_from_source = false AND operation_type IN (${typeParams})`,
            [...DAYCARE_TYPES]
          );
          const activeCount = active.rows[0].n as number;
          if (!pullLooksComplete(operations.length, activeCount)) {
            console.warn(
              `skipping removed_from_source: pulled ${operations.length} operations, ${activeCount} active in snapshot (< ${MARK_REMOVED_MIN_RATIO * 100}%)`
            );
            skipRemove = true;
          }
        }
        if (!skipRemove) {
          await client.query("BEGIN");
          try {
            const markedFac = await markMissing(client, "facilities", "operation_id", fac.keys, seenAt, scoped);
            await markMissing(client, "inspections", "activity_id", insp.keys, seenAt, scoped);
            await markMissing(client, "violations", "non_compliance_id", viol.keys, seenAt, scoped);
            if (alertable && markedFac.rows.length) {
              removedEvents = await insertEvents(
                client,
                runId,
                planFacilityRemoved(markedFac.rows),
                true
              );
            }
            await client.query("COMMIT");
          } catch (err) {
            await client.query("ROLLBACK");
            throw err;
          }
        }
      }
      return {
        facilities: operations.length,
        inspections: activities.length,
        violations: deficiencies.length,
        events: fac.events + insp.events + viol.events + removedEvents,
      };
    });
    events = result.events;

    await pool.query(
      `UPDATE refresh_runs SET finished_at = now(), status = 'ok',
        facilities_seen = $2, inspections_seen = $3, violations_seen = $4, events_written = $5
       WHERE id = $1`,
      [runId, result.facilities, result.inspections, result.violations, result.events]
    );

    let alerts: RefreshResult["alerts"];
    if (opts.sendAlerts !== false) {
      try {
        alerts = await sendAlertDigest({ runId });
      } catch (err) {
        console.error("alert digest failed", err);
        alerts = { skipped: true, reason: "alerts_error" };
      }
    }
    return { runId, ...result, alerts };
  } catch (err) {
    try {
      await pool.query(
        `UPDATE refresh_runs SET finished_at = now(), status = 'error', error = $2, events_written = $3
         WHERE id = $1 AND status = 'running'`,
        [runId, err instanceof Error ? err.message : String(err), events]
      );
    } catch (updateErr) {
      console.error("failed to mark refresh_runs error", updateErr);
    }
    throw err;
  }
}

function argValue(flag: string): string | undefined {
  const prefixed = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (prefixed) return prefixed.slice(flag.length + 1);
  const i = process.argv.indexOf(flag);
  if (i >= 0) return process.argv[i + 1];
  return undefined;
}

const invoked = process.argv[1] && /refresh\.(js|ts)$/.test(process.argv[1].replaceAll("\\", "/"));
if (invoked) {
  const city = argValue("--city") || process.env.REFRESH_CITY;
  const limitRaw = argValue("--limit") || process.env.REFRESH_LIMIT;
  refreshTexas({
    city: city || undefined,
    operationLimit: limitRaw ? Number(limitRaw) : undefined,
    sendAlerts: !process.argv.includes("--no-alerts"),
  })
    .then((r) => {
      console.log(JSON.stringify(r, null, 2));
      return closePool();
    })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      closePool().finally(() => process.exit(1));
    });
}
