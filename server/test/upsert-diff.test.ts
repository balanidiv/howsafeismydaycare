import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { planFacilities, planFacilityRemoved, planInspections, planViolations } from "../src/diff.js";
import { stableHash, violationBusinessFields } from "../src/hash.js";
import { partitionWrites } from "../src/upsert.js";

const fixtures = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/soda-pages.json"), "utf8")
);

test("new non_compliance_id emits new_violation once", () => {
  const plan = planViolations(new Map(), fixtures.violations);
  const types = plan.events.map((e) => e.event_type);
  assert.deepEqual(types, ["new_violation", "new_violation"]);
  assert.equal(plan.writes.length, 2);
});

test("same business hash does not emit another event", () => {
  const row = fixtures.violations[0];
  const existing = new Map([
    [
      "nc-1",
      {
        content_hash: stableHash(violationBusinessFields(row)),
        raw: row,
      },
    ],
  ]);
  const rewrite = { ...row, extra_noise: "soda rewrite" };
  const plan = planViolations(existing, [rewrite]);
  assert.equal(plan.events.length, 0);
  assert.equal(plan.writes[0].hashChanged, false);
  assert.equal(plan.writes[0].isNew, false);
});

test("correction-date flip emits violation_corrected", () => {
  const open = fixtures.violations[0];
  const existing = new Map([
    [
      "nc-1",
      {
        content_hash: stableHash(violationBusinessFields(open)),
        raw: open,
      },
    ],
  ]);
  const closed = {
    ...open,
    corrected_date: "2026-03-01T00:00:00.000",
    date_correction_verified: "2026-03-02T00:00:00.000",
  };
  const plan = planViolations(existing, [closed]);
  assert.equal(plan.events.length, 1);
  assert.equal(plan.events[0].event_type, "violation_corrected");
  assert.equal(plan.events[0].source_key, "nc-1");
});

test("rewriting an already-corrected row is not a new correction event", () => {
  const closed = fixtures.violations[1];
  const existing = new Map([
    [
      "nc-2",
      {
        content_hash: "old-hash-not-matching",
        raw: closed,
      },
    ],
  ]);
  const plan = planViolations(existing, [{ ...closed, narrative: "tweaked" }]);
  assert.equal(plan.events.some((e) => e.event_type === "violation_corrected"), false);
  assert.equal(plan.events.some((e) => e.event_type === "new_violation"), false);
});

test("new inspection emits new_inspection; identical rewrite does not", () => {
  const row = fixtures.inspections[0];
  const first = planInspections(new Map(), [row]);
  assert.equal(first.events[0].event_type, "new_inspection");
  const existing = new Map([
    [row.activity_id, { content_hash: first.writes[0].content_hash, raw: row }],
  ]);
  const again = planInspections(existing, [row]);
  assert.equal(again.events.length, 0);
});

test("planFacilityRemoved emits one facility_removed event per transition", () => {
  const events = planFacilityRemoved([
    {
      operation_id: "1",
      operation_number: "100",
      last_seen: "2026-04-01T00:00:00.000Z",
      operation_name: "Alpha",
    },
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].event_type, "facility_removed");
  assert.equal(events[0].operation_number, "100");
  assert.equal(events[0].payload.last_seen, "2026-04-01T00:00:00.000Z");
});

test("partitionWrites skips unchanged hashes and only touches last_seen keys", () => {
  const split = partitionWrites([
    {
      kind: "facility",
      key: "1",
      row: {},
      content_hash: "a",
      isNew: true,
      hashChanged: true,
    },
    {
      kind: "facility",
      key: "2",
      row: {},
      content_hash: "b",
      isNew: false,
      hashChanged: true,
    },
    {
      kind: "facility",
      key: "3",
      row: {},
      content_hash: "c",
      isNew: false,
      hashChanged: false,
    },
  ]);
  assert.deepEqual(
    split.persist.map((w) => w.key),
    ["1", "2"]
  );
  assert.deepEqual(split.touch, ["3"]);
});

test("license status change emits license_status_changed; same status rewrite does not", () => {
  const open = fixtures.page1[0];
  const first = planFacilities(new Map(), [open]);
  assert.equal(first.events.length, 0);
  const existing = new Map([
    [open.operation_id, { content_hash: first.writes[0].content_hash, raw: open, operation_number: open.operation_number }],
  ]);
  const closed = { ...open, operation_status: "N" };
  const flipped = planFacilities(existing, [closed]);
  assert.equal(flipped.events[0].event_type, "license_status_changed");
  const existing2 = new Map([
    [open.operation_id, { content_hash: flipped.writes[0].content_hash, raw: closed }],
  ]);
  const nameOnly = planFacilities(existing2, [{ ...closed, operation_name: "Alpha Care Renamed" }]);
  assert.equal(nameOnly.events.length, 0);
});
