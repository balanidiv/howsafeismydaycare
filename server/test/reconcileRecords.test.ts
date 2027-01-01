import assert from "node:assert/strict";
import { test } from "node:test";
import { matchIds } from "../src/reconcileRecords.js";

test("reserve existing IDs and preserve multiplicity, operation and activity boundaries", () => {
  const row = (id: string, op = "1", a = "123") => ({
    non_compliance_id: id,
    operation_id: op,
    activity_id: a,
    standard_number_description: "Supervision",
  });
  const matches = matchIds(
    [row("A"), row("B"), row("X", "2"), row("Y", "1", "456")],
    [row("C"), row("A"), row("D")],
    "non_compliance_id",
  );
  assert.deepEqual([...matches], [["C", "B"]]);
});
test("reject an unexplained statewide ID change instead of sending mass alerts", () => {
  const prior = Array.from({ length: 1100 }, (_, i) => ({
    activity_id: String(i),
  }));
  assert.throws(
    () => matchIds(prior, [{ activity_id: "x" }], "activity_id"),
    /unmatched/,
  );
});

test("a reused ID can move between operations without moving the underlying inspection", () => {
  const visit = (operation_id: string, activity_id: string) => ({
    operation_id, activity_id, activity_date: "2026-09-01", activity_type: "Inspection",
  });
  const a = visit("1", "11"), b = visit("2", "22");
  const swapped = [visit("1", "22"), visit("2", "11")];
  assert.deepEqual([...matchIds([a, b], swapped, "activity_id")], [["22", "11"], ["11", "22"]]);
  const moved = visit("2", "11");
  const archived = { ...a, removed_from_source: true };
  const replacement = matchIds([archived], [moved], "activity_id").get("11");
  assert.ok(replacement && replacement !== "11");
  const stored = visit("2", replacement);
  assert.equal(matchIds([archived, stored], [moved], "activity_id").get("11"), replacement);
});

test("new IDs created for another operation do not count toward the statewide match threshold", () => {
  const prior = Array.from({ length: 1100 }, (_, i) => ({ operation_id: "1", activity_id: String(i) }));
  const reused = prior.map(row => ({ ...row, operation_id: "2" }));
  assert.throws(() => matchIds(prior, reused, "activity_id"), /unmatched/);
  const retired = prior.map(row => ({ ...row, removed_from_source: true }));
  assert.equal(matchIds(retired, reused, "activity_id").size, reused.length);
});

test("rotating finding IDs across and within licenses preserves existing findings and permits corrections", () => {
  const finding = (operation_id: string, activity_id: string, non_compliance_id: string) => ({
    operation_id, activity_id, non_compliance_id, standard_number_description: "First aid",
  });
  const previous = [finding("A", "a1", "11"), finding("A", "a2", "12"), finding("B", "b1", "13")];
  const current = [finding("A", "a1", "12"), finding("A", "a2", "13"), finding("B", "b1", "11")];
  const ids = matchIds(previous, current, "non_compliance_id");
  assert.deepEqual(current.map(row => ids.get(row.non_compliance_id)), ["11", "12", "13"]);
  const corrected = previous.map(row => ({ ...row, standard_number_description: "First aid kit" }));
  assert.equal(matchIds(previous, corrected, "non_compliance_id").size, 0);
  const duplicate = finding("A", "a1", "10");
  assert.equal(matchIds([previous[0], duplicate], [corrected[0], duplicate], "non_compliance_id").size, 0);
});

test("renumbered visits on the same day stay paired with their own findings when order changes", () => {
  const visit = (activity_id: string) => ({
    activity_id, operation_id: "1", activity_date: "2026-09-01", activity_type: "Inspection",
  });
  const standard = (activity_id: string, standard_number_description: string) => ({
    activity_id, standard_number_description,
  });
  const ids = matchIds([visit("2"), visit("1")], [visit("3"), visit("4")], "activity_id", {
    previous: [standard("1", "Gate"), standard("2", "Drill"), standard("2", "First aid")],
    current: [standard("3", "First aid"), standard("3", "Drill"), standard("4", "Gate")],
  });
  assert.equal(ids.get("3"), "2");
  assert.equal(ids.get("4"), "1");
  const overlap = matchIds([visit("2"), visit("1")], [visit("2"), visit("3")], "activity_id", {
    previous: [standard("1", "Gate")],
    current: [standard("2", "Gate")],
  });
  assert.equal(overlap.get("2"), "1");
  assert.equal(overlap.get("3"), "2");
});
