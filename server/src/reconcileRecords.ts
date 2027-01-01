import type pg from "pg";

type Row = Record<string, unknown>;
type Key = "activity_id" | "non_compliance_id";
type Snapshots = { previous: Row[]; current: Row[] };
type Identity = (row: Row) => string | null;

// IDs are unique statewide in one publication, but a later publication
// can assign an old ID to a different license. Give the new owner a stable
// fallback in case we cannot pair the row with one of its existing records.
function reassignedIds(
  previous: Row[], current: Row[], id: Key, incoming: Set<string>, key: Identity,
) {
  const prior = new Map<string, Row>();
  for (const row of previous) prior.set(String(row[id]), row);
  let moved: Set<string> | undefined;
  function taken(candidate: string, row: Row) {
    const old = prior.get(candidate);
    if (!old) return false;
    if (String(old.operation_id) !== String(row.operation_id)) return true;
    // Preserve ordinary corrections unless the original identity also
    // appeared under a different ID. An unchanged duplicate is not a move.
    const original = key(old);
    if (!original || original === key(row)) return false;
    if (!moved) {
      moved = new Set();
      for (const item of current) {
        const previousItem = prior.get(String(item[id]));
        const identity = key(item);
        if (identity && (!previousItem || key(previousItem) !== identity)) moved.add(identity);
      }
    }
    return moved.has(original);
  }
  const replacements = new Map<string, string>();
  for (const row of current) {
    const source = String(row[id]);
    if (!taken(source, row)) continue;
    const owner = String(row.operation_id);
    let scoped = `tx:${encodeURIComponent(owner)}:${encodeURIComponent(source)}`;
    while (incoming.has(scoped) || taken(scoped, row)) {
      scoped = "tx:" + scoped;
    }
    replacements.set(source, scoped);
  }
  return replacements;
}

// A center can have two visits of the same type on the same day. Use their
// unchanged standards to distinguish them. Ignore added or removed findings
// so a new standard alone never implies a new visit.
function repeatedVisitKeys(previous: Row[], current: Row[], findings: Snapshots, key: Identity) {
  const first = new Map<string, Row>();
  const groups = new Map<string, Snapshots>();
  for (const row of previous) {
    if (row.removed_from_source) continue;
    const identity = key(row);
    if (!identity) continue;
    const seen = first.get(identity);
    if (!seen) first.set(identity, row);
    else if (groups.has(identity)) groups.get(identity)!.previous.push(row);
    else groups.set(identity, { previous: [seen, row], current: [] });
  }
  const result = new Map<Row, string>();
  if (!groups.size) return result;
  for (const row of current) groups.get(key(row) ?? "")?.current.push(row);
  function standards(side: keyof Snapshots) {
    const lists = new Map<string, string[]>();
    for (const group of groups.values()) {
      for (const row of group[side]) lists.set(String(row.activity_id), []);
    }
    for (const row of findings[side]) {
      if (!row.removed_from_source) lists.get(String(row.activity_id))?.push(String(row.standard_number_description));
    }
    return (row: Row) => lists.get(String(row.activity_id)) ?? [];
  }
  const before = standards("previous");
  const after = standards("current");
  for (const [identity, group] of groups) {
    if (group.previous.length !== group.current.length) continue;
    const changes = new Map<string, number>();
    for (const standard of group.previous.flatMap(before)) changes.set(standard, (changes.get(standard) ?? 0) - 1);
    for (const standard of group.current.flatMap(after)) changes.set(standard, (changes.get(standard) ?? 0) + 1);
    const signature = (values: string[]) => JSON.stringify(values.filter(value => !changes.get(value)).sort());
    const old = group.previous.map(row => signature(before(row))).sort();
    const next = group.current.map(row => signature(after(row))).sort();
    if (!old.every((value, i) => value === next[i])) continue;
    for (const row of group.previous) result.set(row, identity + signature(before(row)));
    for (const row of group.current) result.set(row, identity + signature(after(row)));
  }
  return result;
}

// Texas sometimes renumbers the entire activities and findings feeds. Keep
// internal IDs for the same event across snapshots. Reserve surviving IDs
// first, then pair unmatched occurrences one-to-one, never across licenses.
export function matchIds(previous: Row[], current: Row[], id: Key, findings?: Snapshots) {
  const naturalKey = (row: Row) => {
    const fields =
      id === "activity_id"
        ? [row.operation_id, row.activity_date, row.activity_type]
        : [row.operation_id, row.activity_id, row.standard_number_description];
    return fields.every(Boolean) ? JSON.stringify(fields) : null;
  };
  const repeated = findings && repeatedVisitKeys(previous, current, findings, naturalKey);
  const key = (row: Row) => repeated?.get(row) ?? naturalKey(row);
  const incoming = new Set(current.map((row) => String(row[id])));
  const matches = reassignedIds(previous, current, id, incoming, key);
  for (const [source, scoped] of matches) {
    incoming.delete(source);
    incoming.add(scoped);
  }
  const reserved = new Set<string>();
  const available = new Map<string, string[]>();
  let active = 0;
  for (const row of previous) {
    if (row.removed_from_source) continue;
    active++;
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
  let retained = reserved.size;
  for (const row of current) {
    const source = String(row[id]);
    if (reserved.has(matches.get(source) ?? source)) continue;
    const identity = key(row);
    const prior = identity && available.get(identity)?.pop();
    if (prior) {
      matches.set(source, prior);
      retained++;
    }
  }
  // Stop instead of publishing a second baseline as new alerts.
  if (active > 1000 && retained < active * 0.8) {
    throw new Error("Too many unmatched Texas records for " + id);
  }
  return matches;
}

export async function reconcileRecords(
  client: pg.PoolClient,
  activities: Row[],
  findings: Row[],
) {
  // Archived records still own their IDs in the unique index. Only load
  // archived IDs present in this publication, and exclude them from pairing.
  const existingActivities = await client.query(
    `SELECT operation_id, activity_id, activity_date, activity_type, removed_from_source
     FROM inspections WHERE state='TX' AND (NOT removed_from_source OR activity_id = ANY($1::text[]))
     ORDER BY activity_id DESC`,
    [activities.map(row => row.activity_id)],
  );
  const existingFindings = await client.query(
    `SELECT operation_id, activity_id, non_compliance_id, standard_number_description, removed_from_source
     FROM violations WHERE state='TX' AND (NOT removed_from_source OR non_compliance_id = ANY($1::text[]))
     ORDER BY non_compliance_id DESC`,
    [findings.map(row => row.non_compliance_id)],
  );
  const activityIds = matchIds(
    existingActivities.rows,
    activities,
    "activity_id",
    { previous: existingFindings.rows, current: findings },
  );
  for (const row of [...activities, ...findings]) {
    const prior = activityIds.get(String(row.activity_id));
    if (prior) {
      row.source_activity_id = row.activity_id;
      row.activity_id = prior;
    }
  }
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
