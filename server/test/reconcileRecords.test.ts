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
