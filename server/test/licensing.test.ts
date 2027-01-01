import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboard, type Account } from "../src/alertPages.js";
import { planFacilities } from "../src/diff.js";
import { newStatusChanges, statusLabel } from "../src/licensing.js";
import { renderViolationEmail } from "../src/violationEmail.js";

const open = {
  operation_id: "1", operation_number: "100", operation_status: "Y", temporarily_closed: "NO",
  type_of_issuance: "Full Permit", corrective_action: "NO", adverse_action: "NO",
};

test("only newly reported closures and active actions are eligible for licensing email", () => {
  const changed = { ...open, temporarily_closed: "YES", corrective_action: "Yes" };
  const plan = planFacilities(new Map(), [changed]);
  assert.equal(plan.events.length, 0, "first sighting is silent");
  assert.deepEqual(newStatusChanges(open, changed), ["temporarily_closed", "corrective_action"]);
  assert.deepEqual(newStatusChanges(changed, changed), []);
  assert.deepEqual(newStatusChanges(changed, open), []);
  assert.deepEqual(newStatusChanges(open, { ...open, operation_status: "N" }), ["inactive"]);
  assert.deepEqual(newStatusChanges(open, {}), []);
  assert.deepEqual(newStatusChanges(open, { ...open, operation_name: "Closed for renovation" }), []);
});

test("an adverse-action flag alone cannot establish a license suspension", () => {
  const flagged = { ...open, adverse_action: "YES" };
  const before = planFacilities(new Map(), [open]).writes[0];
  const plan = planFacilities(new Map([["1", { raw: open, content_hash: before.content_hash }]]), [flagged]);
  assert.equal(plan.events.length, 1);
  assert.deepEqual(plan.events[0].payload.changes, ["adverse_action"]);
  assert.equal(statusLabel(plan.events[0].payload.changes), "New adverse action");
  assert.deepEqual(newStatusChanges(flagged, { ...flagged, operation_status: "N" }), ["inactive"]);
  assert.deepEqual(newStatusChanges(flagged, { ...flagged, adverse_action: "Suspension pending" }), []);
  assert.deepEqual(newStatusChanges(flagged, { ...flagged, adverse_action: "Emergency suspension" }), ["suspended"]);
  assert.equal(statusLabel(["suspended"]), "License suspension");
});

const links = {
  recordHref: (number: string) => `/tx/${number}`,
  manageHref: "/alerts",
  unsubscribeHref: "/unsubscribe",
};

test("status-only messages and mixed digests link the right records without mislabeling a violation", () => {
  const status = {
    event_type: "license_status_changed", operation_number: "100", operation_id: "1", operation_name: "A & B",
    payload: { changes: ["temporarily_closed", "corrective_action", "<untrusted>"], narrative: "private" },
  };
  const single = renderViolationEmail([status], links);
  assert.equal(single.subject, "Texas daycare status update");
  for (const body of [single.text, single.html]) {
    assert.match(body, /Temporarily closed · New corrective action/);
    assert.match(body, /\/tx\/100/);
    assert.match(body, /InspectionAndComplianceHistory\?operationId=1/);
    assert.doesNotMatch(body, /violation|untrusted|private|suspension/i);
  }
  const mixed = renderViolationEmail([status, {
    operation_number: "101", event_type: "new_violation",
    payload: { standard_risk_level: "High", standard_number_description: "A sample standard" },
  }], links);
  assert.equal(mixed.subject, "2 Texas daycare updates");
  for (const body of [mixed.text, mixed.html]) {
    assert.match(body, /New corrective action/);
    assert.match(body, /New severe finding/);
    assert.match(body, /A sample standard/);
    assert.equal(body.match(/\/unsubscribe/g)?.length, 1);
  }
});

test("email preferences show an explicit opt-in, a reversible choice and a delivery warning", () => {
  const account: Account = {
    id: "1", email: "parent@example.test", customer: false, paid: false,
    delivery: "email", verifying: false, phone: null,
  };
  const render = (extra: Partial<Account>) => dashboard({
    env: {}, account: { ...account, ...extra },
    saved: [{ operation_number: "100", operation_name: "Example", city: "Austin" }],
    results: [], q: "", page: 1, notice: "", updates: [],
  });
  assert.match(render({}), /Turn on licensing emails/);
  assert.match(render({ statusAlerts: true }), /Turn off licensing emails/);
  const blocked = render({ emailBlocked: true });
  assert.match(blocked, /Email delivery to parent@example.test is paused/);
  assert.match(blocked, /mailto:support@safedaycares.com/);
  assert.doesNotMatch(blocked, /Email to parent|Turn on licensing emails/);
  assert.doesNotMatch(render({ delivery: "paused" }), /Turn on licensing emails/);
  assert.match(render({ statusAlerts: true, emailBlocked: true }), /Paused[\s\S]*Turn off licensing emails/);
});
