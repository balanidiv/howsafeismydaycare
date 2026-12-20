import type pg from "pg";
import { hhscRecordUrl, LAST_SEEN_CHUNK, LOOKUP_CHUNK, UPSERT_CHUNK } from "./config.js";
import type { ExistingRow, PlannedEvent, PlannedWrite } from "./diff.js";
import { planFacilities, planInspections, planViolations } from "./diff.js";
import { chunk } from "./soda.js";

export function partitionWrites(writes: PlannedWrite[]): {
  persist: PlannedWrite[];
  touch: string[];
} {
  const persist: PlannedWrite[] = [];
  const touch: string[] = [];
  for (const w of writes) {
    if (w.isNew || w.hashChanged) persist.push(w);
    else touch.push(w.key);
  }
  return { persist, touch };
}

async function loadExisting(
  client: pg.PoolClient,
  table: "facilities" | "inspections" | "violations",
  keyColumn: string,
  keys: string[]
): Promise<Map<string, ExistingRow>> {
  const map = new Map<string, ExistingRow>();
  if (!keys.length) return map;
  const extra = table === "facilities" ? ", operation_number" : "";
  for (const part of chunk(keys, LOOKUP_CHUNK)) {
    const res = await client.query(
      `SELECT ${keyColumn} AS key, content_hash, raw${extra} FROM ${table} WHERE ${keyColumn} = ANY($1)`,
      [part]
    );
    for (const row of res.rows) {
      map.set(String(row.key), {
        content_hash: row.content_hash,
        raw: row.raw,
        operation_number: row.operation_number,
      });
    }
  }
  return map;
}

async function bumpLastSeen(
  client: pg.PoolClient,
  table: "facilities" | "inspections" | "violations",
  keyColumn: string,
  keys: string[]
): Promise<void> {
  for (const part of chunk(keys, LAST_SEEN_CHUNK)) {
    if (!part.length) continue;
    await client.query(
      `UPDATE ${table}
       SET last_seen = now(), removed_from_source = false
       WHERE ${keyColumn} = ANY($1)`,
      [part]
    );
  }
}

function valuePlaceholders(rows: number, cols: number): string {
  const parts: string[] = [];
  let n = 1;
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < cols; c++) cells.push(`$${n++}`);
    parts.push(`(${cells.join(",")})`);
  }
  return parts.join(",");
}

export async function insertEvents(
  client: pg.PoolClient,
  runId: number,
  events: PlannedEvent[],
  alertable = true
): Promise<number> {
  let written = 0;
  for (const part of chunk(events, 100)) {
    if (!part.length) continue;
    const params: unknown[] = [];
    for (const ev of part) {
      params.push(
        runId,
        ev.event_type,
        ev.operation_id,
        ev.operation_number,
        ev.source_key,
        ev.content_hash,
        ev.payload,
        alertable
      );
    }
    const res = await client.query(
      `INSERT INTO diff_events
        (refresh_run_id, event_type, operation_id, operation_number, source_key, content_hash, payload, alertable)
       VALUES ${valuePlaceholders(part.length, 8)}
       ON CONFLICT (event_type, source_key, content_hash) DO NOTHING`,
      params
    );
    written += res.rowCount ?? 0;
  }
  return written;
}

function facilityParams(w: PlannedWrite) {
  const r = w.row;
  return [
    String(r.operation_id || ""),
    String(r.operation_number || r.operation_id || ""),
    r.operation_name ?? null,
    r.operation_type ?? null,
    r.operation_status ?? null,
    r.temporarily_closed ?? null,
    r.address_line ?? null,
    r.location_address ?? null,
    r.city ?? null,
    r.county ?? null,
    r.zipcode ?? null,
    r.phone_number ?? null,
    r.total_capacity ?? null,
    r.licensed_to_serve_ages ?? null,
    r.hours_of_operation ?? null,
    r.days_of_operation ?? null,
    r.type_of_issuance ?? null,
    r.issuance_date ?? null,
    r.adverse_action ?? null,
    r.corrective_action ?? null,
    r.website_address ?? null,
    hhscRecordUrl(String(r.operation_id || "")),
    r,
    w.content_hash,
  ];
}

export async function applyFacilityWrites(client: pg.PoolClient, writes: PlannedWrite[]): Promise<void> {
  const { persist, touch } = partitionWrites(writes);
  await bumpLastSeen(client, "facilities", "operation_id", touch);
  for (const part of chunk(persist, UPSERT_CHUNK)) {
    if (!part.length) continue;
    const params: unknown[] = [];
    for (const w of part) params.push(...facilityParams(w));
    await client.query(
      `INSERT INTO facilities (
        operation_id, operation_number, operation_name, operation_type, operation_status,
        temporarily_closed, address_line, location_address, city, county, zipcode, phone_number,
        total_capacity, licensed_to_serve_ages, hours_of_operation, days_of_operation,
        type_of_issuance, issuance_date, adverse_action, corrective_action, website_address,
        source_url, raw, content_hash, first_seen, last_seen, removed_from_source
      ) VALUES ${facilityValueSql(part.length)}
      ON CONFLICT (state, operation_id) DO UPDATE SET
        operation_number = EXCLUDED.operation_number,
        operation_name = EXCLUDED.operation_name,
        operation_type = EXCLUDED.operation_type,
        operation_status = EXCLUDED.operation_status,
        temporarily_closed = EXCLUDED.temporarily_closed,
        address_line = EXCLUDED.address_line,
        location_address = EXCLUDED.location_address,
        city = EXCLUDED.city,
        county = EXCLUDED.county,
        zipcode = EXCLUDED.zipcode,
        phone_number = EXCLUDED.phone_number,
        total_capacity = EXCLUDED.total_capacity,
        licensed_to_serve_ages = EXCLUDED.licensed_to_serve_ages,
        hours_of_operation = EXCLUDED.hours_of_operation,
        days_of_operation = EXCLUDED.days_of_operation,
        type_of_issuance = EXCLUDED.type_of_issuance,
        issuance_date = EXCLUDED.issuance_date,
        adverse_action = EXCLUDED.adverse_action,
        corrective_action = EXCLUDED.corrective_action,
        website_address = EXCLUDED.website_address,
        source_url = EXCLUDED.source_url,
        raw = EXCLUDED.raw,
        content_hash = EXCLUDED.content_hash,
        last_seen = now(),
        removed_from_source = false`,
      params
    );
  }
}

function facilityValueSql(rows: number): string {
  const parts: string[] = [];
  let n = 1;
  for (let r = 0; r < rows; r++) {
    const cells: string[] = [];
    for (let c = 0; c < 24; c++) cells.push(`$${n++}`);
    parts.push(`(${cells.join(",")}, now(), now(), false)`);
  }
  return parts.join(",");
}

export async function applyInspectionWrites(client: pg.PoolClient, writes: PlannedWrite[]): Promise<void> {
  const { persist, touch } = partitionWrites(writes);
  await bumpLastSeen(client, "inspections", "activity_id", touch);
  for (const part of chunk(persist, UPSERT_CHUNK)) {
    if (!part.length) continue;
    const params: unknown[] = [];
    const parts: string[] = [];
    let n = 1;
    for (const w of part) {
      const r = w.row;
      params.push(
        String(r.activity_id || ""),
        String(r.operation_id || ""),
        r.activity_date ?? null,
        r.activity_type ?? null,
        r.violation_found ?? null,
        r,
        w.content_hash
      );
      parts.push(
        `($${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++}, now(), now(), false)`
      );
    }
    await client.query(
      `INSERT INTO inspections (
        activity_id, operation_id, activity_date, activity_type, violation_found,
        raw, content_hash, first_seen, last_seen, removed_from_source
      ) VALUES ${parts.join(",")}
      ON CONFLICT (state, activity_id) DO UPDATE SET
        operation_id = EXCLUDED.operation_id,
        activity_date = EXCLUDED.activity_date,
        activity_type = EXCLUDED.activity_type,
        violation_found = EXCLUDED.violation_found,
        raw = EXCLUDED.raw,
        content_hash = EXCLUDED.content_hash,
        last_seen = now(),
        removed_from_source = false`,
      params
    );
  }
}

export async function applyViolationWrites(client: pg.PoolClient, writes: PlannedWrite[]): Promise<void> {
  const { persist, touch } = partitionWrites(writes);
  await bumpLastSeen(client, "violations", "non_compliance_id", touch);
  for (const part of chunk(persist, UPSERT_CHUNK)) {
    if (!part.length) continue;
    const params: unknown[] = [];
    const parts: string[] = [];
    let n = 1;
    for (const w of part) {
      const r = w.row;
      params.push(
        String(r.non_compliance_id || ""),
        r.activity_id ?? null,
        String(r.operation_id || ""),
        r.standard_risk_level ?? null,
        r.standard_number_description ?? null,
        r.narrative ?? null,
        r.corrected_at_inspection ?? null,
        r.corrected_date ?? null,
        r.date_correction_verified ?? null,
        r,
        w.content_hash
      );
      parts.push(
        `($${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++},$${n++}, now(), now(), false)`
      );
    }
    await client.query(
      `INSERT INTO violations (
        non_compliance_id, activity_id, operation_id, standard_risk_level,
        standard_number_description, narrative, corrected_at_inspection,
        corrected_date, date_correction_verified, raw, content_hash,
        first_seen, last_seen, removed_from_source
      ) VALUES ${parts.join(",")}
      ON CONFLICT (state, non_compliance_id) DO UPDATE SET
        activity_id = EXCLUDED.activity_id,
        operation_id = EXCLUDED.operation_id,
        standard_risk_level = EXCLUDED.standard_risk_level,
        standard_number_description = EXCLUDED.standard_number_description,
        narrative = EXCLUDED.narrative,
        corrected_at_inspection = EXCLUDED.corrected_at_inspection,
        corrected_date = EXCLUDED.corrected_date,
        date_correction_verified = EXCLUDED.date_correction_verified,
        raw = EXCLUDED.raw,
        content_hash = EXCLUDED.content_hash,
        last_seen = now(),
        removed_from_source = false`,
      params
    );
  }
}

export type MarkedFacility = {
  operation_id: string;
  operation_number: string;
  last_seen: Date | string;
  operation_name: string | null;
};

export async function markMissing(
  client: pg.PoolClient,
  table: "facilities" | "inspections" | "violations",
  keyColumn: string,
  seenKeys: string[],
  seenAt: Date,
  scopedOperationIds?: string[]
): Promise<{ count: number; rows: MarkedFacility[] }> {
  const returning = table === "facilities" ? " RETURNING operation_id, operation_number, last_seen, operation_name" : "";
  if (scopedOperationIds && scopedOperationIds.length) {
    const res = await client.query(
      `UPDATE ${table} SET removed_from_source = true
       WHERE last_seen < $1 AND ${keyColumn} <> ALL($2)
         AND operation_id = ANY($3) AND removed_from_source = false${returning}`,
      [seenAt, seenKeys, scopedOperationIds]
    );
    return { count: res.rowCount ?? 0, rows: (res.rows || []) as MarkedFacility[] };
  }
  if (!seenKeys.length) return { count: 0, rows: [] };
  const res = await client.query(
    `UPDATE ${table} SET removed_from_source = true
     WHERE last_seen < $1 AND ${keyColumn} <> ALL($2) AND removed_from_source = false${returning}`,
    [seenAt, seenKeys]
  );
  return { count: res.rowCount ?? 0, rows: (res.rows || []) as MarkedFacility[] };
}

async function inChunks<T>(
  client: pg.PoolClient,
  incoming: T[],
  fn: (part: T[]) => Promise<void>
): Promise<void> {
  for (const part of chunk(incoming, LOOKUP_CHUNK)) {
    await client.query("BEGIN");
    try {
      await fn(part);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
  }
}

export async function upsertFacilities(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number,
  alertable = true
): Promise<{ events: number; keys: string[]; numberByOpId: Map<string, string>; persistCount: number; touchCount: number }> {
  let events = 0;
  let persistCount = 0;
  let touchCount = 0;
  const allKeys: string[] = [];
  const numberByOpId = new Map<string, string>();
  for (const row of incoming) {
    if (row.operation_id && row.operation_number) {
      numberByOpId.set(String(row.operation_id), String(row.operation_number));
    }
  }
  await inChunks(client, incoming, async (part) => {
    const keys = part.map((r) => String(r.operation_id || "")).filter(Boolean);
    allKeys.push(...keys);
    const existing = await loadExisting(client, "facilities", "operation_id", keys);
    const plan = planFacilities(existing, part);
    const split = partitionWrites(plan.writes);
    persistCount += split.persist.length;
    touchCount += split.touch.length;
    await applyFacilityWrites(client, plan.writes);
    events += await insertEvents(client, runId, plan.events, alertable);
  });
  return { events, keys: allKeys, numberByOpId, persistCount, touchCount };
}

export async function upsertInspections(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number,
  numberByOpId: Map<string, string>,
  alertable = true
): Promise<{ events: number; keys: string[]; persistCount: number; touchCount: number }> {
  let events = 0;
  let persistCount = 0;
  let touchCount = 0;
  const allKeys: string[] = [];
  await inChunks(client, incoming, async (part) => {
    const keys = part.map((r) => String(r.activity_id || "")).filter(Boolean);
    allKeys.push(...keys);
    const existing = await loadExisting(client, "inspections", "activity_id", keys);
    const plan = planInspections(existing, part, numberByOpId);
    const split = partitionWrites(plan.writes);
    persistCount += split.persist.length;
    touchCount += split.touch.length;
    await applyInspectionWrites(client, plan.writes);
    events += await insertEvents(client, runId, plan.events, alertable);
  });
  return { events, keys: allKeys, persistCount, touchCount };
}

export async function upsertViolations(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number,
  numberByOpId: Map<string, string>,
  alertable = true
): Promise<{ events: number; keys: string[]; persistCount: number; touchCount: number }> {
  let events = 0;
  let persistCount = 0;
  let touchCount = 0;
  const allKeys: string[] = [];
  await inChunks(client, incoming, async (part) => {
    const keys = part.map((r) => String(r.non_compliance_id || "")).filter(Boolean);
    allKeys.push(...keys);
    const existing = await loadExisting(client, "violations", "non_compliance_id", keys);
    const plan = planViolations(existing, part, numberByOpId);
    const split = partitionWrites(plan.writes);
    persistCount += split.persist.length;
    touchCount += split.touch.length;
    await applyViolationWrites(client, plan.writes);
    events += await insertEvents(client, runId, plan.events, alertable);
  });
  return { events, keys: allKeys, persistCount, touchCount };
}
