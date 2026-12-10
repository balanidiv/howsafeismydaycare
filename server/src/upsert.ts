import type pg from "pg";
import { hhscRecordUrl } from "./config.js";
import type { ExistingRow, PlannedEvent, PlannedWrite } from "./diff.js";
import { planFacilities, planInspections, planViolations } from "./diff.js";

async function loadExisting(
  client: pg.PoolClient,
  table: "facilities" | "inspections" | "violations",
  keyColumn: string,
  keys: string[]
): Promise<Map<string, ExistingRow>> {
  const map = new Map<string, ExistingRow>();
  if (!keys.length) return map;
  const extra = table === "facilities" ? ", operation_number" : "";
  const res = await client.query(
    `SELECT ${keyColumn} AS key, content_hash, raw${extra} FROM ${table} WHERE ${keyColumn} = ANY($1)`,
    [keys]
  );
  for (const row of res.rows) {
    map.set(String(row.key), {
      content_hash: row.content_hash,
      raw: row.raw,
      operation_number: row.operation_number,
    });
  }
  return map;
}

export async function insertEvents(
  client: pg.PoolClient,
  runId: number,
  events: PlannedEvent[]
): Promise<number> {
  let written = 0;
  for (const ev of events) {
    const res = await client.query(
      `INSERT INTO diff_events
        (refresh_run_id, event_type, operation_id, operation_number, source_key, content_hash, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (event_type, source_key, content_hash) DO NOTHING`,
      [runId, ev.event_type, ev.operation_id, ev.operation_number, ev.source_key, ev.content_hash, ev.payload]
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
  for (const w of writes) {
    await client.query(
      `INSERT INTO facilities (
        operation_id, operation_number, operation_name, operation_type, operation_status,
        temporarily_closed, address_line, location_address, city, county, zipcode, phone_number,
        total_capacity, licensed_to_serve_ages, hours_of_operation, days_of_operation,
        type_of_issuance, issuance_date, adverse_action, corrective_action, website_address,
        source_url, raw, content_hash, first_seen, last_seen, removed_from_source
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,
        now(), now(), false
      )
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
      facilityParams(w)
    );
  }
}

export async function applyInspectionWrites(client: pg.PoolClient, writes: PlannedWrite[]): Promise<void> {
  for (const w of writes) {
    const r = w.row;
    await client.query(
      `INSERT INTO inspections (
        activity_id, operation_id, activity_date, activity_type, violation_found,
        raw, content_hash, first_seen, last_seen, removed_from_source
      ) VALUES ($1,$2,$3,$4,$5,$6,$7, now(), now(), false)
      ON CONFLICT (state, activity_id) DO UPDATE SET
        operation_id = EXCLUDED.operation_id,
        activity_date = EXCLUDED.activity_date,
        activity_type = EXCLUDED.activity_type,
        violation_found = EXCLUDED.violation_found,
        raw = EXCLUDED.raw,
        content_hash = EXCLUDED.content_hash,
        last_seen = now(),
        removed_from_source = false`,
      [
        String(r.activity_id || ""),
        String(r.operation_id || ""),
        r.activity_date ?? null,
        r.activity_type ?? null,
        r.violation_found ?? null,
        r,
        w.content_hash,
      ]
    );
  }
}

export async function applyViolationWrites(client: pg.PoolClient, writes: PlannedWrite[]): Promise<void> {
  for (const w of writes) {
    const r = w.row;
    await client.query(
      `INSERT INTO violations (
        non_compliance_id, activity_id, operation_id, standard_risk_level,
        standard_number_description, narrative, corrected_at_inspection,
        corrected_date, date_correction_verified, raw, content_hash,
        first_seen, last_seen, removed_from_source
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), now(), false)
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
      [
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
        w.content_hash,
      ]
    );
  }
}

export async function markMissing(
  client: pg.PoolClient,
  table: "facilities" | "inspections" | "violations",
  keyColumn: string,
  seenKeys: string[],
  seenAt: Date,
  scopedOperationIds?: string[]
): Promise<number> {
  if (scopedOperationIds && scopedOperationIds.length) {
    const res = await client.query(
      `UPDATE ${table} SET removed_from_source = true
       WHERE last_seen < $1 AND ${keyColumn} <> ALL($2)
         AND operation_id = ANY($3) AND removed_from_source = false`,
      [seenAt, seenKeys, scopedOperationIds]
    );
    return res.rowCount ?? 0;
  }
  if (!seenKeys.length) return 0;
  const res = await client.query(
    `UPDATE ${table} SET removed_from_source = true
     WHERE last_seen < $1 AND ${keyColumn} <> ALL($2) AND removed_from_source = false`,
    [seenAt, seenKeys]
  );
  return res.rowCount ?? 0;
}

export async function upsertFacilities(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number
): Promise<{ events: number; keys: string[]; numberByOpId: Map<string, string> }> {
  const keys = incoming.map((r) => String(r.operation_id || "")).filter(Boolean);
  const existing = await loadExisting(client, "facilities", "operation_id", keys);
  const plan = planFacilities(existing, incoming);
  await applyFacilityWrites(client, plan.writes);
  const events = await insertEvents(client, runId, plan.events);
  const numberByOpId = new Map<string, string>();
  for (const row of incoming) {
    if (row.operation_id && row.operation_number) {
      numberByOpId.set(String(row.operation_id), String(row.operation_number));
    }
  }
  return { events, keys: plan.seenKeys, numberByOpId };
}

export async function upsertInspections(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number,
  numberByOpId: Map<string, string>
): Promise<{ events: number; keys: string[] }> {
  const keys = incoming.map((r) => String(r.activity_id || "")).filter(Boolean);
  const existing = await loadExisting(client, "inspections", "activity_id", keys);
  const plan = planInspections(existing, incoming, numberByOpId);
  await applyInspectionWrites(client, plan.writes);
  const events = await insertEvents(client, runId, plan.events);
  return { events, keys: plan.seenKeys };
}

export async function upsertViolations(
  client: pg.PoolClient,
  incoming: Record<string, unknown>[],
  runId: number,
  numberByOpId: Map<string, string>
): Promise<{ events: number; keys: string[] }> {
  const keys = incoming.map((r) => String(r.non_compliance_id || "")).filter(Boolean);
  const existing = await loadExisting(client, "violations", "non_compliance_id", keys);
  const plan = planViolations(existing, incoming, numberByOpId);
  await applyViolationWrites(client, plan.writes);
  const events = await insertEvents(client, runId, plan.events);
  return { events, keys: plan.seenKeys };
}
