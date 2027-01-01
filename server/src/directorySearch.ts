import type pg from "pg";
import { filterProfiles, gradeKey } from "./directoryFilters.js";
import { hasDirectoryFilters, type directoryQuery } from "./directoryQuery.js";
import { gradeFacility } from "./grade.js";
import { mapPin, zipCenter, type MapPin } from "./mapData.js";
import { searchFacilities, searchProfiles, type FacilityRow, type SearchProfile } from "./queries.js";

type Request = ReturnType<typeof directoryQuery>;
type Candidate = { facility: SearchProfile; miles?: number; precision?: MapPin["precision"] };
type Grade = { key: string; revision?: string; until: number };
type GradeCache = { grades: Map<string, Grade>; pending: Map<string, Promise<void>> };
type Match = { facility: FacilityRow; miles?: number; precision?: MapPin["precision"] };
type Results = { matches: Match[]; error?: string };

// Fetch only the fields used by the rubric. Never issue Places requests while
// filtering, and never cache a user's location, search or Google content.
async function lookupGrades(db: pg.Pool, profiles: SearchProfile[], now: number, grades: Map<string, Grade>) {
  const ids = profiles.map((f) => f.operation_id);
  const [inspections, violations] = await Promise.all([
    db.query(`SELECT operation_id, activity_id, activity_date, activity_type, violation_found
      FROM inspections WHERE state='TX' AND operation_id=ANY($1) AND NOT removed_from_source`, [ids]),
    db.query(`SELECT operation_id, activity_id, standard_risk_level, corrected_date, date_correction_verified
      FROM violations WHERE state='TX' AND operation_id=ANY($1) AND NOT removed_from_source`, [ids]),
  ]);
  const byId = new Map(ids.map(id => [id, { visits: [] as pg.QueryResultRow[], findings: [] as pg.QueryResultRow[] }]));
  for (const i of inspections.rows) byId.get(i.operation_id)?.visits.push(i);
  for (const v of violations.rows) byId.get(v.operation_id)?.findings.push(v);
  for (const profile of profiles) {
    const { visits, findings } = byId.get(profile.operation_id)!;
    const key = gradeKey(gradeFacility(profile, visits, findings, now).grade);
    // Texas publishes calendar dates. Recheck on the next UTC day even if
    // no new import has arrived, so a visit ages out of the 730-day window.
    const until = (Math.floor(now / 86400000) + 1) * 86400000;
    grades.set(profile.operation_id, { key, revision: profile.revision, until });
  }
}

// Filter grades before paging. Look ahead in batches so a first-page search
// for an A does not load the histories of all 14,000+ Texas providers.
async function gradePage(db: pg.Pool, rows: Candidate[], filter: string, offset: number, limit: number, cache: GradeCache) {
  const { grades, pending } = cache;
  const now = Date.now();
  const matches: Candidate[] = [];
  const batch = 200;
  let skip = offset;
  for (let i = 0; i < rows.length && matches.length < limit; i += batch) {
    const part = rows.slice(i, i + batch);
    const missing = part.map((row) => row.facility).filter((f) => {
      const cached = grades.get(f.operation_id);
      return !cached || cached.revision !== f.revision || cached.until <= now;
    });
    if (missing.length) {
      // The same statewide first page can be requested before its first
      // query completes. Share the read, and never retain a failed promise.
      const batchKey = JSON.stringify(missing.map(f => [f.operation_id, f.revision]));
      let work = pending.get(batchKey);
      if (!work) {
        work = lookupGrades(db, missing, now, grades).finally(() => pending.delete(batchKey));
        pending.set(batchKey, work);
      }
      await work;
    }
    for (const row of part) {
      if (grades.get(row.facility.operation_id)?.key !== filter) continue;
      if (skip > 0) skip--;
      else matches.push(row);
      if (matches.length === limit) break;
    }
  }
  return matches;
}

export function directorySearch() {
  // Entries are keyed by a real operation ID. The full import advances
  // last_seen for every facility, invalidating cached letters immediately.
  const cache: GradeCache = { grades: new Map(), pending: new Map() };
  return async (db: pg.Pool, query: Request, offset: number, limit: number): Promise<Results> => {
    const { q, city, near, grade } = query;
    if (!hasDirectoryFilters(query)) {
      const rows = await searchFacilities(db, { query: q, city, offset, limit });
      return { matches: rows.map((facility) => ({ facility })) };
    }
    const zip = /^\d{5}$/.test(near);
    const center = zip ? zipCenter(near) : null;
    if (query.invalidNear || (zip && !center)) {
      return { matches: [], error: "We couldn’t locate that area. Try another Texas ZIP code." };
    }
    if (query.hours === "custom" && query.pickup === query.dropoff) {
      return { matches: [], error: "Choose different drop-off and pickup times." };
    }
    const profiles = await searchProfiles(db, { query: q, city, near, grade });
    const rows: Candidate[] = profiles.map((facility) => ({ facility }));
    const candidates = filterProfiles(rows, query, (row) => {
      const pin = mapPin(row.facility);
      row.precision = pin.precision;
      return pin.point;
    }, center);
    if (offset >= candidates.length) return { matches: [] };
    const selected = grade
      ? await gradePage(db, candidates, grade, offset, limit, cache)
      : candidates.slice(offset, offset + limit);
    if (!selected.length) return { matches: [] };
    const result = await db.query<FacilityRow>(
      "SELECT * FROM facilities WHERE state='TX' AND NOT removed_from_source AND operation_id=ANY($1)",
      [selected.map((row) => row.facility.operation_id)],
    );
    const byId = new Map(result.rows.map((f) => [f.operation_id, f]));
    const matches: Match[] = [];
    for (const row of selected) {
      const facility = byId.get(row.facility.operation_id);
      if (facility) matches.push({ ...row, facility });
    }
    return { matches };
  };
}
