import { setTimeout as waitFor } from "node:timers/promises";
import { recordCheck } from "./alertHealth.js";
import { checkOperations } from "./operations.js";
import { notifyReports } from "./recordReports.js";
import { reconcileRecords } from "./reconcileRecords.js";
import { closePool, getPool, withClient } from "./db.js";
import { migrate } from "./migrate.js";
import {
  assertAlertSecrets,
  DATASETS,
  daycareTypeWhere,
  MARK_REMOVED_MIN_RATIO,
  REFRESH_LOCK,
  sodaDelayMs,
} from "./config.js";
import { paginateByIds, paginateSoda, type FetchLike, type SleepFn } from "./soda.js";
import { planFacilityRemoved } from "./diff.js";
import {
  insertEvents,
  markMissing,
  upsertFacilities,
  upsertInspections,
  upsertViolations,
} from "./upsert.js";
import { sendAlertDigest } from "./alerts.js";

// Texas exposes the publisher's revision as epoch seconds. A failed metadata
// check must never prevent the daily full import or clear pending deliveries.
async function publicationRevision(dataset: string): Promise<number | null> {
  try {
    const response = await fetch("https://data.texas.gov/api/views/" + dataset + ".json", {
      signal: AbortSignal.timeout(12000),
    });
    if (response.ok) {
      const value = Number((await response.json()).rowsUpdatedAt);
      if (Number.isSafeInteger(value) && value > 0) return value;
    }
  } catch {
    /* full refresh still runs at the daily boundary */
  }
  console.warn("Texas publication metadata unavailable", dataset);
  return null;
}

export function dueForImport(
  last: Date | undefined,
  previous: number | null,
  current: number | null,
  now = new Date(),
) {
  const boundary = new Date(now);
  boundary.setUTCHours(11, 0, 0, 0);
  if (now < boundary) boundary.setUTCDate(boundary.getUTCDate() - 1);
  return !last || last < boundary || (current !== null && current !== previous);
}

export type RefreshOptions = {
  scheduled?: boolean;
  readRevision?: (dataset: string) => Promise<number | null>;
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
  ratio = MARK_REMOVED_MIN_RATIO,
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

function inOpSet(rows: Record<string, unknown>[], opSet: Set<string>): Record<string, unknown>[] {
  return rows.filter((r) => opSet.has(String(r.operation_id || "")));
}

export async function refreshTexas(opts: RefreshOptions = {}): Promise<RefreshResult> {
  assertAlertSecrets();
  await migrate();
  const pool = getPool();
  const delayMs = opts.delayMs ?? sodaDelayMs();
  const appToken = opts.appToken ?? process.env.SODA_APP_TOKEN;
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
      let revision: number | null = null;
      let operationRevision: number | null = null;
      if (opts.scheduled) {
        if (opts.city || opts.operationLimit || opts.maxPages !== undefined || opts.markRemoved === false)
          throw Error("Scheduled imports must cover all Texas providers");
        // A closure can be published independently of any new violations.
        const readRevision = opts.readRevision ?? publicationRevision;
        revision = await readRevision(DATASETS.nonCompliance);
        if (delayMs) await (opts.sleep ?? waitFor)(delayMs);
        operationRevision = await readRevision(DATASETS.operations);
        const prior = (
          await lockClient.query(`SELECT finished_at, violation_revision, operation_revision
          FROM refresh_runs WHERE status='ok' AND full_snapshot ORDER BY finished_at DESC LIMIT 1`)
        ).rows[0];
        if (
          !dueForImport(
            prior?.finished_at,
            prior?.violation_revision ? Number(prior.violation_revision) : null,
            revision,
          ) && (operationRevision === null || operationRevision === Number(prior?.operation_revision))
        ) {
          const alerts = opts.sendAlerts === false ? undefined : await sendAlertDigest({});
          const result = {
            runId: 0,
            facilities: 0,
            inspections: 0,
            violations: 0,
            events: 0,
            skipped: true,
            reason: "unchanged",
            alerts,
          };
          await recordCheck(lockClient, result);
          if (opts.sendAlerts !== false) await notifyReports(pool, process.env)
            .catch(() => console.error("Record reports pending delivery"));
          return result;
        }
      }
      const result = await runRefresh(opts, pool, delayMs, appToken, revision, operationRevision);
      if (opts.scheduled) await recordCheck(lockClient, result);
      if (opts.scheduled && opts.sendAlerts !== false) await notifyReports(pool, process.env)
        .catch(() => console.error("Record reports pending delivery"));
      return result;
    } catch (err) {
      if (opts.scheduled) {
        await recordCheck(lockClient, null).catch(() => console.error("Could not record failed check"));
      }
      throw err;
    } finally {
      if (opts.scheduled && opts.sendAlerts !== false) {
        await checkOperations(pool, "worker", process.env)
          .catch(() => console.error("Could not check public alert status"));
      }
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
  revision: number | null,
  operationRevision: number | null,
): Promise<RefreshResult> {
  const partial = Boolean(
    opts.city || opts.operationLimit || opts.maxPages != null || opts.markRemoved === false,
  );
  const run = await pool.query(
    `INSERT INTO refresh_runs (status, filter_city) VALUES ('running', $1) RETURNING id`,
    [opts.city || null],
  );
  const runId = Number(run.rows[0].id);
  let events = 0;

  try {
    const priorOk = await pool.query(
      `SELECT 1 FROM refresh_runs WHERE status = 'ok' AND full_snapshot AND id <> $1 LIMIT 1`,
      [runId],
    );
    const alertable = !partial && Boolean(priorOk.rowCount);
    if (partial && priorOk.rowCount) throw new Error("Use an isolated database for a partial refresh");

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
    const wait = opts.sleep ?? waitFor;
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

    if (!partial) {
      // Compare all source rows, including residential records excluded from this directory.
      const feeds = [
        [DATASETS.operations, operations, "operation_id", operationsWhere()],
        [DATASETS.activities, activitiesRaw, "activity_id", undefined],
        [DATASETS.nonCompliance, deficienciesRaw, "non_compliance_id", undefined],
      ] as const;
      for (const [dataset, rows, key, where] of feeds) {
        if (delayMs) await wait(delayMs);
        const [count] = await paginateSoda({
          ...relatedOpts,
          dataset,
          where,
          select: "count(*) as n",
          maxPages: 1,
        });
        if (
          Number(count?.n) !== rows.length ||
          !rows.length ||
          rows.some((r) => !r[key] || !r.operation_id) ||
          new Set(rows.map((r) => String(r[key]))).size !== rows.length
        )
          throw new Error(`Incomplete or duplicate Texas source rows in ${dataset}`);
      }
      if (operations.some((r) => !r.operation_number) || !activities.length || !deficiencies.length)
        throw new Error("Missing operation numbers or related Texas data");
      for (const [table, rows] of [
        ["facilities", operations],
        ["inspections", activities],
        ["violations", deficiencies],
      ] as const) {
        const current = await pool.query(
          `SELECT count(*)::int AS n FROM ${table} WHERE state='TX' AND NOT removed_from_source`,
        );
        if (!pullLooksComplete(rows.length, current.rows[0].n))
          throw new Error(`Unexpected Texas row count drop in ${table}`);
      }
    }
    const result = await withClient(async (client) => {
      await client.query("BEGIN");
      try {
        if (!partial) await reconcileRecords(client, activities, deficiencies);
        const fac = await upsertFacilities(client, operations, runId, alertable);
        const insp = await upsertInspections(client, activities, runId, fac.numberByOpId, alertable);
        const viol = await upsertViolations(client, deficiencies, runId, fac.numberByOpId, alertable);
        let removedEvents = 0;
        if (!partial) {
          const missing = await markMissing(client, "facilities");
          await markMissing(client, "inspections", insp.keys);
          await markMissing(client, "violations", viol.keys);
          if (alertable && missing.length)
            removedEvents = await insertEvents(client, runId, planFacilityRemoved(missing), true);
        }
        events = fac.events + insp.events + viol.events + removedEvents;
        await client.query(
          `UPDATE refresh_runs SET finished_at=clock_timestamp(), status='ok', full_snapshot=$2,
            facilities_seen=$3, inspections_seen=$4, violations_seen=$5, events_written=$6,
            violation_revision=$7, operation_revision=$8 WHERE id=$1`,
          [runId, !partial, operations.length, activities.length, deficiencies.length, events, revision, operationRevision],
        );
        await client.query("COMMIT");
        return {
          facilities: operations.length,
          inspections: activities.length,
          violations: deficiencies.length,
          events,
        };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    });

    let alerts: RefreshResult["alerts"];
    if (!partial && opts.sendAlerts !== false) {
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
        [runId, err instanceof Error ? err.message : String(err), events],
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
    scheduled: process.argv.includes("--scheduled"),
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
