import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { gradeFacility, gradeOf, isScarDriver, parentRiskWord } from "../src/grade.js";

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
    defs.map((d) => ({ raw: d }))
  );
}

test("adapter matches grade.js on clean, open High, closed, and corrected High fixtures", () => {
  const cases: Array<{ name: string; op: unknown; defs: unknown[]; acts: unknown[] }> = [
    { name: "clean", op: open, defs: [], acts: [act("clean-1", 30, "INSPECTION", "N")] },
    {
      name: "open High",
      op: open,
      defs: [def({ id: "h1", level: "High", desc: "746.3707 - Smoking, cigarettes, tobacco" })],
      acts: [act("h1", 20, "INSPECTION", "Y"), act("clean-1", 30, "INSPECTION", "N")],
    },
    { name: "closed", op: closed, defs: [], acts: [act("clean-1", 30)] },
    {
      name: "one corrected High",
      op: open,
      defs: [def({ id: "one", level: "High", corr: daysAgoFromNow(5), ver: daysAgoFromNow(4), at: "Y" })],
      acts: [act("one", 10, "INSPECTION", "N")],
    },
  ];
  for (const c of cases) {
    const direct = g.gradeOf(c.op, c.defs, c.acts);
    const wrapped = viaAdapter(c.op, c.defs, c.acts);
    assert.equal(wrapped.grade.letter, direct.letter, c.name + " letter");
    assert.equal(wrapped.grade.score, direct.score, c.name + " score");
    assert.equal(wrapped.grade.uncorrectedHigh, direct.uncorrectedHigh, c.name + " uncorrectedHigh");
    assert.equal(wrapped.driver, g.gradeDriver(direct, c.defs, c.acts), c.name + " driver");
    assert.equal(gradeOf(c.op, c.defs, c.acts).letter, direct.letter, c.name + " re-export");
  }
});

test("card driver uses singular violation for a count of one", () => {
  const defs = [def({ id: "one", level: "High", corr: daysAgoFromNow(5), ver: daysAgoFromNow(4), at: "Y" })];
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
