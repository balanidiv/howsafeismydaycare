import type pg from "pg";

type Row = Record<string, unknown>;
type Key = "activity_id" | "non_compliance_id";

// Texas sometimes renumbers the entire activities and findings feeds. Keep
// internal IDs for the same event across snapshots. Reserve surviving IDs
// first, then pair unmatched occurrences one-to-one, never across licenses.
export function matchIds(previous: Row[], current: Row[], id: Key) {
  const key = (row: Row) => {
    const fields =
      id === "activity_id"
        ? [row.operation_id, row.activity_date, row.activity_type]
        : [row.operation_id, row.activity_id, row.standard_number_description];
    return fields.every(Boolean) ? JSON.stringify(fields) : null;
  };
  const incoming = new Set(current.map((row) => String(row[id])));
  const reserved = new Set<string>();
  const available = new Map<string, string[]>();
  for (const row of previous) {
    const original = String(row[id]);
    if (incoming.has(original)) {
      reserved.add(original);
      continue;
    }
    const identity = key(row);
    if (!identity) continue;
    let ids = available.get(identity);
    if (!ids) available.set(identity, (ids = []));
    ids.push(original);
  }
  const matches = new Map<string, string>();
  for (const row of current) {
    const source = String(row[id]);
    if (reserved.has(source)) continue;
    const identity = key(row);
    const prior = identity && available.get(identity)?.pop();
    if (prior) matches.set(source, prior);
  }
  // Stop instead of publishing a second baseline as new alerts.
  if (
    previous.length > 1000 &&
    matches.size + reserved.size < previous.length * 0.8
  ) {
    throw new Error("Too many unmatched Texas records for " + id);
  }
  return matches;
}

export async function reconcileRecords(
  client: pg.PoolClient,
  activities: Row[],
  findings: Row[],
) {
  const existingActivities =
    await client.query(`SELECT operation_id, activity_id, activity_date, activity_type
    FROM inspections WHERE state='TX' AND NOT removed_from_source ORDER BY activity_id DESC`);
  const activityIds = matchIds(
    existingActivities.rows,
    activities,
    "activity_id",
  );
  for (const row of [...activities, ...findings]) {
    const prior = activityIds.get(String(row.activity_id));
    if (prior) {
      row.source_activity_id = row.activity_id;
      row.activity_id = prior;
    }
  }
  const existingFindings =
    await client.query(`SELECT operation_id, activity_id, non_compliance_id, standard_number_description
    FROM violations WHERE state='TX' AND NOT removed_from_source ORDER BY non_compliance_id DESC`);
  const findingIds = matchIds(
    existingFindings.rows,
    findings,
    "non_compliance_id",
  );
  for (const row of findings) {
    const prior = findingIds.get(String(row.non_compliance_id));
    if (prior) {
      row.source_non_compliance_id = row.non_compliance_id;
      row.non_compliance_id = prior;
    }
  }
}
