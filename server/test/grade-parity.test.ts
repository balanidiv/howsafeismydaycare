import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { gradeFacility, isScarDriver, parentRiskWord } from "../src/grade.js";

const require = createRequire(import.meta.url);
const g = require("../../grade.js");

function daysAgoFromNow(days: number) {
  return new Date(Date.now() - days * 86400000).toISOString();
}

const open = { operation_status: "Y", temporarily_closed: "NO" };
const closed = { operation_status: "N", temporarily_closed: "NO" };

function act(id: string, days: number, type = "INSPECTION", viol: string | null = "N") {
  return {
    activity_id: id,
    activity_date: daysAgoFromNow(days),
    activity_type: type,
    violation_found: viol,
  };
}
function def(opts: {
  id: string;
  level?: string;
  desc?: string;
  corr?: string | null;
  ver?: string | null;
  at?: string;
}) {
  return {
    activity_id: opts.id,
    standard_risk_level: opts.level || "High",
    standard_number_description: opts.desc || "",
    narrative: "",
    corrected_date: opts.corr || null,
    date_correction_verified: opts.ver || null,
    corrected_at_inspection: opts.at || "N",
  };
}

function viaAdapter(op: unknown, defs: unknown[], acts: unknown[]) {
  return gradeFacility(
    { raw: op },
    acts.map((a) => ({ raw: a })),
    defs.map((d) => ({ raw: d })),
  );
}

test("unscored locations get a clearly provisional letter and high findings cannot be washed out", () => {
  const missing = gradeFacility({}, [], []).grade;
  assert.equal(missing.letter, "C");
  assert.equal(missing.provisional, true);
  assert.equal(missing.score, null);
  const high = def({ id: "1" });
  const acts = [act("1", 2), act("2", 3), act("3", 4), act("4", 5)];
  assert.equal(gradeFacility({}, acts, [high]).grade.letter, "F");
  const corrected = gradeFacility({}, acts, [{ ...high, corrected_date: daysAgoFromNow(1) }]).grade;
  assert.ok(corrected.score! <= 89);
  assert.equal(corrected.uncorrectedHigh, false);
  assert.equal(gradeFacility({}, acts, [def({ id: "unknown" })]).grade.score, 79);
  assert.equal(gradeFacility({}, [act("1", 800)], []).grade.score, null);
});

test("weights and evidence thresholds affect the actual score", () => {
  const a = [act("1", 2)];
  const identity = {
    operation_name: "Test care",
    location_address: "1 Main St, Austin, TX 78704",
    city: "Austin",
    zipcode: "78704",
  };
  const ratings = (n: number, days = 1) => ({
    kind: "google-reviews",
    scoreUseApproved: true,
    profile: { id: "test_1", name: identity.operation_name, address: identity.location_address },
    ratings: Array.from({ length: n }, (_, i) => ({
      sourceId: String(i),
      contributorKey: String(i),
      published: daysAgoFromNow(days),
      stars: 1,
    })),
  });
  const reddit = [1, 2, 3].map((i) => ({
    kind: "reddit",
    contributorKey: String(i),
    published: daysAgoFromNow(2),
    sentiment: "negative",
  }));
  const score = (community: unknown[]) => gradeFacility({ ...identity, community }, a, []).grade;
  assert.equal(score([ratings(2), reddit[0]]).coverage, 80);
  assert.equal(score([ratings(3)]).score, 84);
  const result = score([ratings(3), ...reddit]);
  assert.equal(result.score, 80);
  assert.equal(result.coverage, 100);
  assert.equal(result.provisional, false);
  assert.equal(score([ratings(3, 731)]).coverage, 80);
});

test("card driver uses singular violation for a count of one", () => {
  const defs = [
    def({ id: "one", level: "High", corr: daysAgoFromNow(5), ver: daysAgoFromNow(4), at: "Y" }),
  ];
  const acts = [act("one", 10, "INSPECTION", "N")];
  const { driver } = viaAdapter(open, defs, acts);
  assert.equal(driver, "1 severe violation in the last 24 months");
  assert.equal(isScarDriver(driver), true);
  const two = [
    def({ id: "one", level: "High", corr: daysAgoFromNow(5), ver: daysAgoFromNow(4), at: "Y" }),
    def({ id: "two", level: "High", corr: daysAgoFromNow(6), ver: daysAgoFromNow(5), at: "Y" }),
  ];
  const twoActs = [act("one", 10), act("two", 11)];
  const piled = viaAdapter(open, two, twoActs);
  assert.match(piled.driver, /^2 severe violations in the last 24 months$/);
  assert.equal(piled.driver.includes("1 severe violations"), false);
});

test("parent risk words stay High→severe, Medium-High/Medium→moderate, Low→minor", () => {
  assert.equal(parentRiskWord("High"), "severe");
  assert.equal(parentRiskWord("Medium High"), "moderate");
  assert.equal(parentRiskWord("Medium"), "moderate");
  assert.equal(parentRiskWord("Low"), "minor");
  assert.equal(g.parentRiskWord("High"), parentRiskWord("High"));
});
