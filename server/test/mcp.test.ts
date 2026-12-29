import assert from "node:assert/strict";
import { test } from "node:test";
import {
  handleGetFacilityRecord,
  handleListRecentViolations,
  handleSearchFacilities,
} from "../src/mcp.js";
import { createRateLimiter } from "../src/rateLimit.js";
import { listRecentViolations, type FacilityRow } from "../src/queries.js";

const facility: FacilityRow = {
  operation_id: "95997",
  operation_number: "112236",
  operation_name: "ST Matthews Episcopal School",
  operation_type: "Licensed Center",
  operation_status: "Y",
  temporarily_closed: "NO",
  address_line: "8134 MESA DR",
  location_address: "8134 MESA DR  AUSTIN TX- 78759 8615",
  city: "AUSTIN",
  county: "TRAVIS",
  zipcode: "78759 8615",
  phone_number: "5123453040",
  total_capacity: "182",
  licensed_to_serve_ages: "Toddler,Pre-Kindergarten,School",
  hours_of_operation: "09:00 AM-02:30 PM",
  days_of_operation: "Mon,Tue,Wed,Thu,Fri",
  type_of_issuance: "Full Permit",
  issuance_date: "1990-05-08T00:00:00.000",
  adverse_action: "NO",
  corrective_action: "NO",
  website_address: null,
  source_url: null,
  raw: {
    operation_id: "95997",
    operation_number: "112236",
    operation_name: "ST Matthews Episcopal School",
    operation_status: "Y",
    temporarily_closed: "NO",
    city: "AUSTIN",
  },
  content_hash: "x",
  removed_from_source: false,
};

const inspection = {
  activity_id: "a1",
  operation_id: "95997",
  activity_date: new Date().toISOString(),
  activity_type: "INSPECTION",
  violation_found: "N",
  raw: {
    activity_id: "a1",
    operation_id: "95997",
    activity_date: new Date().toISOString(),
    activity_type: "INSPECTION",
    violation_found: "N",
  },
};

const violation = {
  non_compliance_id: "nc-9",
  activity_id: "a1",
  operation_id: "95997",
  standard_risk_level: "Medium",
  standard_number_description: "746.4505 - Storage",
  narrative: "Cubbies unlabeled.",
  corrected_at_inspection: "N",
  corrected_date: "2025-02-28T00:00:00.000",
  date_correction_verified: "2025-03-28T00:00:00.000",
  raw: {
    non_compliance_id: "nc-9",
    activity_id: "a1",
    operation_id: "95997",
    standard_risk_level: "Medium",
    corrected_date: "2025-02-28T00:00:00.000",
    date_correction_verified: "2025-03-28T00:00:00.000",
  },
  city: "AUSTIN",
  operation_name: facility.operation_name,
  operation_number: facility.operation_number,
};

function fakeDb() {
  return {
    query: async (sql: string, params: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ");
      if (s.includes("FROM facilities") && s.includes("LIMIT 1")) {
        return { rows: params[0] === "112236" || params[0] === "95997" ? [facility] : [] };
      }
      if (s.includes("FROM facilities")) {
        return { rows: [facility] };
      }
      if (s.includes("FROM inspections")) {
        return { rows: [inspection] };
      }
      if (s.includes("FROM violations v")) {
        return { rows: [violation] };
      }
      if (s.includes("FROM violations")) {
        return { rows: [violation] };
      }
      return { rows: [] };
    },
  } as never;
}

test("search_facilities returns names and operation numbers", async () => {
  const rows = await handleSearchFacilities(fakeDb(), { query: "Matthews", city: "Austin", limit: 10 });
  assert.equal(rows[0].operation_number, "112236");
  assert.equal(rows[0].name, "ST Matthews Episcopal School");
  assert.equal(rows[0].license_status, "Open");
});

test("get_facility_record includes official URL, parent words, and our grade note", async () => {
  const rec = await handleGetFacilityRecord(fakeDb(), "112236");
  assert.equal("error" in rec, false);
  const found = rec as Awaited<ReturnType<typeof handleGetFacilityRecord>> & {
    official_url: string;
    note: string;
    violations: Array<{ parent_risk_word: string }>;
    grade: { letter: string };
  };
  assert.match(found.official_url, /operationId=95997/);
  assert.match(found.note, /not the state's/);
  assert.equal(found.violations[0].parent_risk_word, "moderate");
  assert.ok(found.grade.letter);
});

test("get_facility_record includes removed_from_source and last_seen", async () => {
  const dropped = {
    ...facility,
    operation_number: "999001",
    removed_from_source: true,
    last_seen: "2026-05-01T12:00:00.000Z",
  };
  const db = {
    query: async (sql: string, params: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ");
      if (s.includes("FROM facilities") && s.includes("LIMIT 1")) {
        return { rows: params[0] === "999001" ? [dropped] : [] };
      }
      return { rows: [] };
    },
  };
  const rec = await handleGetFacilityRecord(db as never, "999001");
  assert.equal("error" in rec, false);
  const found = rec as { removed_from_source: boolean; last_seen: string };
  assert.equal(found.removed_from_source, true);
  assert.match(found.last_seen, /^2026-05-01T12:00:00/);
});

test("get_facility_record accepts operation_id from old Pages links", async () => {
  const rec = await handleGetFacilityRecord(fakeDb(), "95997");
  assert.equal("error" in rec, false);
  assert.equal((rec as { operation_number: string }).operation_number, "112236");
});

test("get_facility_record 404s as not_found", async () => {
  const rec = await handleGetFacilityRecord(fakeDb(), "missing");
  assert.equal((rec as { error: string }).error, "not_found");
});

test("listRecentViolations filters and sorts on inspection activity_date, not last_seen", async () => {
  let sql = "";
  let params: unknown[] = [];
  const db = {
    query: async (q: string, p: unknown[] = []) => {
      sql = q;
      params = p;
      return { rows: [] };
    },
  };
  await listRecentViolations(db as never, { since: "2024-06-01T00:00:00Z", limit: 10 });
  assert.equal(sql.includes("v.last_seen"), false);
  assert.equal(sql.includes("last_seen"), false);
  assert.match(sql, /activity_date/);
  assert.match(sql, /first_seen/);
  assert.match(sql, /LEFT JOIN inspections/i);
  assert.ok(params.includes("2024-06-01T00:00:00Z"));
});

test("list_recent_violations maps native severity to parent words", async () => {
  const rows = await handleListRecentViolations(fakeDb(), { city: "AUSTIN", limit: 5 });
  assert.equal(rows[0].parent_risk_word, "moderate");
  assert.equal(rows[0].standard_risk_level, "Medium");
});

test("rate limiter returns 429 after 60 calls / 5 minutes / IP", () => {
  let now = 0;
  const lim = createRateLimiter({ windowMs: 5 * 60 * 1000, max: 60, now: () => now });
  for (let i = 0; i < 60; i++) {
    assert.equal(lim.check("1.1.1.1").ok, true);
  }
  const blocked = lim.check("1.1.1.1");
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.ok(blocked.retryAfterSec >= 1);
  assert.equal(lim.check("2.2.2.2").ok, true);
  now += 5 * 60 * 1000 + 1;
  assert.equal(lim.check("1.1.1.1").ok, true);
});

test("rate limiter evicts stale IPs from the hits map", () => {
  let now = 0;
  const lim = createRateLimiter({ windowMs: 1000, max: 5, now: () => now });
  assert.equal(lim.check("old").ok, true);
  assert.equal(lim.size(), 1);
  now += 1001;
  assert.equal(lim.check("new").ok, true);
  assert.equal(lim.size(), 1);
});
