import assert from "node:assert/strict";
import { test } from "node:test";
import { previewViolationEmail } from "../demo/previewEmail.js";
import { renderViolationEmail } from "../src/violationEmail.js";

const links = {
  recordHref: (number: string) => `/tx/${encodeURIComponent(number)}`,
  manageHref: "/alerts",
  unsubscribeHref: "/unsubscribe",
};

test("preview uses the delivery template with fictional, escaped details and local links", () => {
  const name = 'The "Tiny" <Trees> & Co.';
  const description = "Crib spacing <example> & clearance";
  const preview = previewViolationEmail({ number: "record/1", name, description, risk: "Medium" });
  const event = {
    operation_name: name,
    operation_number: "record/1",
    payload: {
      standard_number_description: description,
      standard_risk_level: "Medium",
      narrative: "Sensitive narrative",
    },
  };
  const { subject, html, text } = preview;
  assert.equal(preview.from, "Safe Daycares <alerts@example.test>");
  assert.match(text, /^Safe Daycares\n\n/);
  assert.match(html, />Safe Daycares<\/p>/);
  assert.deepEqual({ subject, html, text }, renderViolationEmail([event], links));
  assert.ok(text.includes(name) && text.includes(description));
  assert.doesNotMatch(text, /Sensitive narrative|<a href|&amp;|&lt;|https?:|token=/);
  assert.equal(preview.subject, "New Texas daycare violation");
  assert.match(preview.html, /New moderate finding/);
  assert.match(preview.html, /&quot;Tiny&quot; &lt;Trees&gt; &amp; Co/);
  assert.match(preview.html, /&lt;example&gt; &amp; clearance/);
  assert.doesNotMatch(preview.html, /Sensitive narrative|https?:|token=/);
  assert.deepEqual(
    Array.from(preview.html.matchAll(/href="([^"]+)"/g), (m) => m[1]),
    ["/tx/record%2F1", "/alerts", "/unsubscribe"],
  );
  for (const url of ["https://example.org", "//example.org", "/\\example.org"]) {
    assert.throws(() => previewViolationEmail({ recordHref: url }), /stay inside/);
  }
});

test("multiple violations preserve each record, the official HHSC link and a single unsubscribe link", () => {
  const result = renderViolationEmail(
    [
      { operation_number: "101", operation_id: "one&two", payload: { standard_risk_level: "High" } },
      { operation_number: "102", operation_name: "Example Place", payload: null },
    ],
    { ...links, unsubscribeHref: "https://example.test/unsubscribe?token=sample" },
  );
  assert.equal(result.subject, "2 new Texas daycare violations");
  assert.match(result.html, /New severe finding/);
  assert.match(result.html, /support@safedaycares\.com/);
  assert.match(result.html, /New finding/);
  assert.match(result.html, /Daycare #101/);
  assert.match(result.html, /Example Place/);
  assert.match(result.html, /href="\/tx\/101"/);
  assert.match(result.html, /href="\/tx\/102"/);
  assert.match(
    result.html,
    /childcare\.hhs\.texas\.gov\/Public\/InspectionAndComplianceHistory\?operationId=one%26two/,
  );
  assert.equal(result.html.match(/Read the official Texas record/g)?.length, 1);
  assert.equal(result.html.match(/https:\/\/example.test\/unsubscribe\?token=sample/g)?.length, 1);
});

test("plain text retains the same findings, source and opt-out without markup or private narratives", () => {
  const { text } = renderViolationEmail([
    { operation_name: "Acorn & Finch", operation_number: "5909- 667", operation_id: "one&two",
      payload: { standard_risk_level: "High", standard_number_description: "Emergency\n drill records", narrative: "Private details" } },
    { operation_number: "222" },
  ], { ...links, unsubscribeHref: "https://example.test/unsubscribe?token=sample" });
  assert.match(text, /Acorn & Finch\nNew severe finding\nEmergency drill records\nView daycare record\n\/tx\/5909-%20667/);
  assert.match(text, /Daycare #222\nNew finding\nView daycare record\n\/tx\/222/);
  assert.equal(text.match(/operationId=one%26two/g)?.length, 1);
  assert.equal(text.match(/Unsubscribe\nhttps:\/\/example\.test\/unsubscribe\?token=sample/g)?.length, 1);
  assert.match(text, /Manage alerts\n\/alerts/);
  assert.match(text, /support@safedaycares\.com/);
  assert.doesNotMatch(text, /<a |<div|&amp;|Private details|[Pp]lus|[Ss]tripe|[Uu]pgrade/);
});
