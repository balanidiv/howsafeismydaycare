import {
  facilityBusinessFields,
  inspectionBusinessFields,
  isUncorrectedRow,
  licenseStatusKey,
  stableHash,
  violationBusinessFields,
} from "./hash.js";
import { newStatusChanges } from "./licensing.js";

export type EventType =
  | "new_violation"
  | "violation_corrected"
  | "license_status_changed"
  | "new_inspection"
  | "facility_removed";

export type ExistingRow = {
  content_hash: string;
  raw: Record<string, unknown>;
  operation_number?: string | null;
};

export type PlannedEvent = {
  event_type: EventType;
  operation_id: string;
  operation_number: string | null;
  source_key: string;
  content_hash: string;
  payload: Record<string, unknown>;
};

export type PlannedWrite = {
  kind: "facility" | "inspection" | "violation";
  key: string;
  row: Record<string, unknown>;
  content_hash: string;
  isNew: boolean;
  hashChanged: boolean;
};

export type UpsertPlan = {
  writes: PlannedWrite[];
  events: PlannedEvent[];
  seenKeys: string[];
};

export function planFacilities(
  existing: Map<string, ExistingRow>,
  incoming: Record<string, unknown>[],
  numberByOpId?: Map<string, string>
): UpsertPlan {
  const writes: PlannedWrite[] = [];
  const events: PlannedEvent[] = [];
  const seenKeys: string[] = [];
  for (const row of incoming) {
    const key = String(row.operation_id || "");
    if (!key) continue;
    seenKeys.push(key);
    const content_hash = stableHash(facilityBusinessFields(row));
    const prev = existing.get(key);
    const isNew = !prev;
    const hashChanged = Boolean(prev && prev.content_hash !== content_hash);
    writes.push({ kind: "facility", key, row, content_hash, isNew, hashChanged });
    if (prev && hashChanged) {
      const changes = newStatusChanges(prev.raw, row);
      const from = licenseStatusKey(prev.raw);
      const to = licenseStatusKey(row);
      if (!changes.length && from === to) continue;
      events.push({
        event_type: "license_status_changed",
        operation_id: key,
        operation_number: String(row.operation_number || prev.operation_number || numberByOpId?.get(key) || "") || null,
        source_key: key,
        content_hash: stableHash({ from, to, changes }),
        payload: {
          from,
          to,
          ...(changes.length ? { changes } : {}),
          operation_name: row.operation_name,
        },
      });
    }
  }
  return { writes, events, seenKeys };
}

export function planInspections(
  existing: Map<string, ExistingRow>,
  incoming: Record<string, unknown>[],
  numberByOpId?: Map<string, string>
): UpsertPlan {
  const writes: PlannedWrite[] = [];
  const events: PlannedEvent[] = [];
  const seenKeys: string[] = [];
  for (const row of incoming) {
    const key = String(row.activity_id || "");
    if (!key) continue;
    seenKeys.push(key);
    const content_hash = stableHash(inspectionBusinessFields(row));
    const prev = existing.get(key);
    const isNew = !prev;
    const hashChanged = Boolean(prev && prev.content_hash !== content_hash);
    writes.push({ kind: "inspection", key, row, content_hash, isNew, hashChanged });
    if (isNew) {
      events.push({
        event_type: "new_inspection",
        operation_id: String(row.operation_id || ""),
        operation_number: numberByOpId?.get(String(row.operation_id || "")) || null,
        source_key: key,
        content_hash,
        payload: {
          activity_id: key,
          activity_date: row.activity_date,
          activity_type: row.activity_type,
          violation_found: row.violation_found,
        },
      });
    }
  }
  return { writes, events, seenKeys };
}

export function planViolations(
  existing: Map<string, ExistingRow>,
  incoming: Record<string, unknown>[],
  numberByOpId?: Map<string, string>
): UpsertPlan {
  const writes: PlannedWrite[] = [];
  const events: PlannedEvent[] = [];
  const seenKeys: string[] = [];
  for (const row of incoming) {
    const key = String(row.non_compliance_id || "");
    if (!key) continue;
    seenKeys.push(key);
    const content_hash = stableHash(violationBusinessFields(row));
    const prev = existing.get(key);
    const isNew = !prev;
    const hashChanged = Boolean(prev && prev.content_hash !== content_hash);
    writes.push({ kind: "violation", key, row, content_hash, isNew, hashChanged });
    if (isNew) {
      events.push({
        event_type: "new_violation",
        operation_id: String(row.operation_id || ""),
        operation_number: numberByOpId?.get(String(row.operation_id || "")) || null,
        source_key: key,
        content_hash,
        payload: {
          non_compliance_id: key,
          standard_risk_level: row.standard_risk_level,
          standard_number_description: row.standard_number_description,
          narrative: row.narrative,
        },
      });
    } else if (hashChanged && isUncorrectedRow(prev.raw) && !isUncorrectedRow(row)) {
      events.push({
        event_type: "violation_corrected",
        operation_id: String(row.operation_id || ""),
        operation_number: numberByOpId?.get(String(row.operation_id || "")) || null,
        source_key: key,
        content_hash: stableHash({
          corrected_date: row.corrected_date || "",
          date_correction_verified: row.date_correction_verified || "",
        }),
        payload: {
          non_compliance_id: key,
          corrected_date: row.corrected_date,
          date_correction_verified: row.date_correction_verified,
          standard_risk_level: row.standard_risk_level,
        },
      });
    }
  }
  return { writes, events, seenKeys };
}

export function planFacilityRemoved(
  rows: Array<{
    operation_id: string;
    operation_number?: string | null;
    last_seen?: Date | string | null;
    operation_name?: string | null;
  }>
): PlannedEvent[] {
  const events: PlannedEvent[] = [];
  for (const row of rows) {
    const key = String(row.operation_id || "");
    if (!key) continue;
    const lastSeen = row.last_seen ? new Date(row.last_seen).toISOString() : "";
    events.push({
      event_type: "facility_removed",
      operation_id: key,
      operation_number: row.operation_number ? String(row.operation_number) : null,
      source_key: key,
      content_hash: stableHash({ removed: true, last_seen: lastSeen }),
      payload: {
        last_seen: lastSeen || null,
        operation_name: row.operation_name,
      },
    });
  }
  return events;
}
