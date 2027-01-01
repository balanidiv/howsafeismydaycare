import type pg from "pg";
import { DAYCARE_TYPES, hhscRecordUrl } from "./config.js";
import { gradeFacility } from "./grade.js";

export type FacilityRow = {
  community?: import("./community.js").Evidence[];
  operation_id: string;
  operation_number: string;
  operation_name: string | null;
  operation_type: string | null;
  operation_status: string | null;
  temporarily_closed: string | null;
  address_line: string | null;
  location_address: string | null;
  city: string | null;
  county: string | null;
  zipcode: string | null;
  phone_number: string | null;
  total_capacity: string | null;
  licensed_to_serve_ages: string | null;
  hours_of_operation: string | null;
  days_of_operation: string | null;
  type_of_issuance: string | null;
  issuance_date: string | null;
  adverse_action: string | null;
  corrective_action: string | null;
  website_address: string | null;
  source_url: string | null;
  raw: Record<string, unknown>;
  content_hash: string;
  removed_from_source: boolean;
  last_seen?: Date | string | null;
};

export type InspectionRow = {
  activity_id: string;
  operation_id: string;
  activity_date: string | null;
  activity_type: string | null;
  violation_found: string | null;
  raw: Record<string, unknown>;
};

export type ViolationRow = {
  non_compliance_id: string;
  activity_id: string | null;
  operation_id: string;
  standard_risk_level: string | null;
  standard_number_description: string | null;
  narrative: string | null;
  corrected_at_inspection: string | null;
  corrected_date: string | null;
  date_correction_verified: string | null;
  raw: Record<string, unknown>;
};

export function licenseStatus(row: FacilityRow): string {
  if (row.removed_from_source) return "No longer listed";
  if (row.temporarily_closed?.toUpperCase() === "YES") return "Temporarily closed";
  if (row.operation_status === "Y") return "Open";
  return row.operation_status === "N" ? "Inactive" : "Unknown";
}

const DAYCARE_SQL = DAYCARE_TYPES.map((_, i) => `$${i + 1}`).join(",");

// HHSC shows the leading operation number on some records whose published
// data includes a second number, e.g. "5909- 667". Only accept whole numbers.
function operationAlias(input: string, params: unknown[]): string | null {
  if (/^\d+$/.test(input)) {
    params.push(input + "-%");
    return `operation_number LIKE $${params.length}`;
  }
  const pair = /^(\d+)\s*[-‐‑–—]\s*(\d+)$/.exec(input);
  if (!pair) return null;
  params.push(pair[1] + "-" + pair[2]);
  return `replace(operation_number, ' ', '') = $${params.length}`;
}

type FacilitySearch = { query?: string; city?: string; zip?: string };

function facilitySearch(opts: FacilitySearch, statewide = false) {
  const clauses = [`state='TX'`, `removed_from_source = false`, `operation_type IN (${DAYCARE_SQL})`];
  const params: unknown[] = [...DAYCARE_TYPES];
  const q = (opts.query || "").trim();
  const city = (opts.city || "").trim();
  const zip = (opts.zip || "").trim();

  if (zip) {
    params.push(zip.slice(0, 5) + "%");
    clauses.push(`zipcode LIKE $${params.length}`);
  }
  if (city) {
    params.push(city.toUpperCase());
    clauses.push(`upper(city) = $${params.length}`);
  }
  let priority = "";
  if (q) {
    params.push(q);
    const exact = `operation_number = $${params.length}`;
    const choices = [exact, `operation_id = $${params.length}`];
    const alias = operationAlias(q, params);
    if (alias) {
      choices.push(alias);
      // An HHSC number can also be a ZIP code or a different site's internal ID.
      priority = `(${exact}) DESC, (${alias}) DESC, `;
    } else if (!city) {
      // Visiting a city should show local providers before similarly named
      // businesses elsewhere. Keep those name matches on the following pages.
      priority = `(upper(city) = upper($${params.length})) DESC NULLS LAST, `;
    }
    if (/^\d{5}$/.test(q) && !zip) {
      params.push(q + "%");
      choices.push(`zipcode LIKE $${params.length}`);
    } else {
      params.push("%" + q.toUpperCase() + "%");
      choices.push(`upper(operation_name) LIKE $${params.length}`, `upper(city) LIKE $${params.length}`);
    }
    clauses.push(`(${choices.join(" OR ")})`);
  } else if (!city && !zip && !statewide) {
    params.push("AUSTIN");
    clauses.push(`upper(city) = $${params.length}`);
  }
  return {
    from: `FROM facilities WHERE ${clauses.join(" AND ")}
    ORDER BY ${priority}operation_name ASC, operation_id ASC`,
    params,
  };
}

export async function searchFacilities(
  db: pg.Pool | pg.PoolClient,
  opts: FacilitySearch & { limit?: number; offset?: number }
): Promise<FacilityRow[]> {
  const limit = Math.max(1, Math.min(Number(opts.limit) || 25, 100));
  const { from, params } = facilitySearch(opts);
  params.push(limit, opts.offset ?? 0);
  const sql = `SELECT * ${from}
    LIMIT $${params.length - 1} OFFSET $${params.length}`;
  const res = await db.query(sql, params);
  return res.rows as FacilityRow[];
}

// Filter against only the profile fields we need. Leave the full records and
// narratives in Postgres until the final page of results has been chosen.
export type SearchProfile = Pick<FacilityRow,
  "operation_id" | "operation_type" | "operation_name" | "operation_number" | "city" | "zipcode"
  | "address_line" | "licensed_to_serve_ages" | "hours_of_operation" | "days_of_operation" | "community"
> & {
  geo?: { longitude?: string; latitude?: string } | null;
  revision?: string;
};

export async function searchProfiles(
  db: pg.Pool,
  opts: FacilitySearch & { near?: string; grade?: string },
): Promise<SearchProfile[]> {
  const { from, params } = facilitySearch(opts, true);
  const fields = [
    "operation_id, operation_type, licensed_to_serve_ages, hours_of_operation, days_of_operation",
    ...(opts.near ? ["operation_name, operation_number, city, zipcode, address_line, raw->'location_address_geo' AS geo"] : []),
    ...(opts.grade ? ["last_seen::text AS revision, community"] : []),
  ];
  const result = await db.query<SearchProfile>(`SELECT ${fields.join(", ")} ${from}`, params);
  return result.rows;
}

export async function getFacilityByNumber(
  db: pg.Pool | pg.PoolClient,
  operationNumber: string
): Promise<FacilityRow | null> {
  const res = await db.query(
    `SELECT * FROM facilities WHERE state='TX' AND operation_number = $1 LIMIT 1`,
    [operationNumber]
  );
  return (res.rows[0] as FacilityRow) || null;
}

// Only resolve a short number for reads when a single current record matches.
// Watchlists and email delivery always use the exact published number.
export async function resolveFacilityNumber(
  db: pg.Pool | pg.PoolClient,
  operationNumber: string,
): Promise<FacilityRow | null> {
  const number = operationNumber.trim();
  const exact = await getFacilityByNumber(db, number);
  if (exact) return exact;
  const params: string[] = [];
  const alias = operationAlias(number, params);
  if (!alias) return null;
  const result = await db.query<FacilityRow>(
    `SELECT * FROM facilities WHERE state='TX' AND NOT removed_from_source AND ${alias} LIMIT 2`,
    params,
  );
  return result.rows.length === 1 ? result.rows[0] : null;
}

export async function getFacilityById(
  db: pg.Pool | pg.PoolClient,
  operationId: string
): Promise<FacilityRow | null> {
  const res = await db.query(
    `SELECT * FROM facilities WHERE state='TX' AND operation_id = $1 LIMIT 1`,
    [operationId]
  );
  return (res.rows[0] as FacilityRow) || null;
}

export async function listInspections(
  db: pg.Pool | pg.PoolClient,
  operationId: string
): Promise<InspectionRow[]> {
  const res = await db.query(
    `SELECT * FROM inspections WHERE state='TX' AND operation_id = $1 AND removed_from_source = false
     ORDER BY activity_date DESC NULLS LAST`,
    [operationId]
  );
  return res.rows as InspectionRow[];
}

export async function listViolations(
  db: pg.Pool | pg.PoolClient,
  operationId: string
): Promise<ViolationRow[]> {
  const res = await db.query(
    `SELECT * FROM violations WHERE state='TX' AND operation_id = $1 AND removed_from_source = false
     ORDER BY COALESCE(corrected_date, date_correction_verified) DESC NULLS LAST`,
    [operationId]
  );
  return res.rows as ViolationRow[];
}

export async function listInspectionsForOps(
  db: pg.Pool | pg.PoolClient,
  operationIds: string[]
): Promise<InspectionRow[]> {
  if (!operationIds.length) return [];
  const res = await db.query(
    `SELECT * FROM inspections WHERE state='TX' AND operation_id = ANY($1) AND removed_from_source = false`,
    [operationIds]
  );
  return res.rows as InspectionRow[];
}

export async function listViolationsForOps(
  db: pg.Pool | pg.PoolClient,
  operationIds: string[]
): Promise<ViolationRow[]> {
  if (!operationIds.length) return [];
  const res = await db.query(
    `SELECT * FROM violations WHERE state='TX' AND operation_id = ANY($1) AND removed_from_source = false`,
    [operationIds]
  );
  return res.rows as ViolationRow[];
}

/** Inspection date when present; otherwise the violation's first_seen. */
export const VIOLATION_RECENCY_SQL = `COALESCE(
  CASE
    WHEN i.activity_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN i.activity_date::timestamptz
    ELSE NULL
  END,
  v.first_seen
)`;

export async function listRecentViolations(
  db: pg.Pool | pg.PoolClient,
  opts: { since?: string; severity?: string; city?: string; limit?: number }
): Promise<Array<ViolationRow & { city?: string; operation_name?: string; operation_number?: string }>> {
  const limit = Math.max(1, Math.min(Number(opts.limit) || 25, 100));
  const clauses = [`v.state='TX' AND NOT f.removed_from_source`, `v.removed_from_source = false`, `f.operation_type IN (${DAYCARE_SQL})`];
  const params: unknown[] = [...DAYCARE_TYPES];
  if (opts.since) {
    params.push(opts.since);
    clauses.push(`${VIOLATION_RECENCY_SQL} >= $${params.length}::timestamptz`);
  }
  if (opts.severity) {
    params.push(opts.severity);
    clauses.push(`v.standard_risk_level ILIKE $${params.length}`);
  }
  if (opts.city) {
    params.push(opts.city.toUpperCase());
    clauses.push(`upper(f.city) = $${params.length}`);
  }
  params.push(limit);
  const sql = `
    SELECT v.*, f.city, f.operation_name, f.operation_number
    FROM violations v
    JOIN facilities f ON f.operation_id = v.operation_id AND f.state = v.state
    LEFT JOIN inspections i ON i.state = v.state AND i.activity_id = v.activity_id
    WHERE ${clauses.join(" AND ")}
    ORDER BY ${VIOLATION_RECENCY_SQL} DESC NULLS LAST
    LIMIT $${params.length}
  `;
  const res = await db.query(sql, params);
  return res.rows;
}

export async function listFacilityNumbers(
  db: pg.Pool | pg.PoolClient
): Promise<string[]> {
  const res = await db.query(
    `SELECT operation_number FROM facilities
     WHERE state='TX' AND removed_from_source = false AND operation_type IN (${DAYCARE_SQL})
     ORDER BY operation_number`,
    [...DAYCARE_TYPES]
  );
  return res.rows.map((r: { operation_number: string }) => r.operation_number);
}

export async function facilityCounts(db: pg.Pool | pg.PoolClient): Promise<{
  facilities: number;
  inspections: number;
  violations: number;
  events: number;
}> {
  const [f, i, v, e] = await Promise.all([
    db.query("SELECT count(*)::int AS n FROM facilities"),
    db.query("SELECT count(*)::int AS n FROM inspections"),
    db.query("SELECT count(*)::int AS n FROM violations"),
    db.query("SELECT count(*)::int AS n FROM diff_events"),
  ]);
  return {
    facilities: f.rows[0].n,
    inspections: i.rows[0].n,
    violations: v.rows[0].n,
    events: e.rows[0].n,
  };
}

export function lastInspection(acts: InspectionRow[]): InspectionRow | null {
  let best: InspectionRow | null = null;
  let bestTime = -Infinity;
  const now = Date.now();
  for (const a of acts) {
    if (String(a.activity_type || "").toUpperCase() !== "INSPECTION") continue;
    const t = Date.parse(a.activity_date || "");
    if (!Number.isFinite(t) || t > now) continue;
    if (t > bestTime) {
      bestTime = t;
      best = a;
    }
  }
  return best;
}

export function facilityRecord(
  facility: FacilityRow,
  inspections: InspectionRow[],
  violations: ViolationRow[]
) {
  const { grade, driver } = gradeFacility(facility, inspections, violations);
  return {
    operation_number: facility.operation_number,
    operation_id: facility.operation_id,
    name: facility.operation_name,
    type: facility.operation_type,
    address: facility.operation_type === "Licensed Center" ? facility.location_address || facility.address_line : null,
    city: facility.city,
    zip: String(facility.zipcode || "").slice(0, 5),
    county: facility.county,
    license_status: licenseStatus(facility),
    temporarily_closed: facility.temporarily_closed,
    capacity: facility.total_capacity,
    ages: facility.licensed_to_serve_ages,
    last_inspection: lastInspection(inspections),
    grade: {
      ...grade,
      version: "TX-1",
      driver,

    },
    official_url: hhscRecordUrl(facility.operation_id),
    removed_from_source: Boolean(facility.removed_from_source),
    last_seen: facility.last_seen ? new Date(facility.last_seen).toISOString() : null,
    inspections,
    violations,
  };
}
