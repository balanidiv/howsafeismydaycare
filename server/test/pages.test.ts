import assert from "node:assert/strict";
import { test } from "node:test";
import { renderFacilityPage, renderHome } from "../src/pages.js";
import type { FacilityRow, InspectionRow, ViolationRow } from "../src/queries.js";

function facility(over: Partial<FacilityRow> = {}): FacilityRow {
  return {
    operation_id: "95997",
    operation_number: "112236",
    operation_name: "Example Care",
    operation_type: "Licensed Center",
    operation_status: "Y",
    temporarily_closed: "NO",
    address_line: "1 Main",
    location_address: "123 MAIN ST  AUSTIN TX- 78745 4304",
    city: "AUSTIN",
    county: "TRAVIS",
    zipcode: "78745 4304",
    phone_number: null,
    total_capacity: "10",
    licensed_to_serve_ages: "Infant,Toddler,Pre-Kindergarten",
    hours_of_operation: "07:00 AM-06:00 PM",
    days_of_operation: "Mon,Tue,Wed,Thu,Fri",
    type_of_issuance: null,
    issuance_date: null,
    adverse_action: "NO",
    corrective_action: "NO",
    website_address: null,
    source_url: null,
    raw: { operation_status: "Y", temporarily_closed: "NO" },
    content_hash: "x",
    removed_from_source: false,
    ...over,
  };
}

const inspection: InspectionRow = {
  activity_id: "a1",
  operation_id: "95997",
  activity_date: "2026-04-01T00:00:00.000Z",
  activity_type: "INSPECTION",
  violation_found: "Y",
  raw: {},
};

const severe: ViolationRow = {
  non_compliance_id: "nc1",
  activity_id: "a1",
  operation_id: "95997",
  standard_risk_level: "High",
  standard_number_description: "746.1201 - Supervision",
  narrative: "Child left unattended.",
  corrected_at_inspection: "N",
  corrected_date: null,
  date_correction_verified: null,
  raw: { standard_risk_level: "High" },
};

test("home cards put Learn more after the violation summary and use singular grammar", () => {
  const html = renderHome({
    q: "Example",
    rows: [
      {
        facility: facility({
          raw: { operation_status: "Y", temporarily_closed: "NO" },
        }),
        inspections: [
          {
            ...inspection,
            raw: {
              activity_id: "one",
              activity_date: new Date(Date.now() - 10 * 86400000).toISOString(),
              activity_type: "INSPECTION",
              violation_found: "N",
            },
          },
        ],
        violations: [
          {
            ...severe,
            corrected_date: new Date(Date.now() - 5 * 86400000).toISOString(),
            date_correction_verified: new Date(Date.now() - 4 * 86400000).toISOString(),
            raw: {
              activity_id: "one",
              standard_risk_level: "High",
              standard_number_description: "746.1201 - Supervision",
              corrected_date: new Date(Date.now() - 5 * 86400000).toISOString(),
              date_correction_verified: new Date(Date.now() - 4 * 86400000).toISOString(),
            },
          },
        ],
      },
    ],
  });
  assert.match(html, /1 severe violation in the last 24 months/);
  assert.equal(html.includes("1 severe violations"), false);
  const driverAt = html.indexOf("grade-driver");
  const learnAt = html.indexOf('class="learn"');
  assert.ok(driverAt >= 0 && learnAt > driverAt, "Learn more follows the driver line in DOM order");
});

test("facility page lists Findings above Inspections with a SEVERE stamp pill", () => {
  const html = renderFacilityPage({
    facility: facility(),
    inspections: [inspection],
    violations: [severe],
  });
  const findingsAt = html.indexOf("<h2>Findings</h2>");
  const inspectionsAt = html.indexOf("<h2>Inspections</h2>");
  assert.ok(findingsAt >= 0 && inspectionsAt > findingsAt);
  assert.match(html, /class="risk High">SEVERE</);
  assert.equal(html.includes("read the inspections above"), false);
  assert.match(html, /rel="canonical" href="http:\/\/localhost:3000\/tx\/112236"/);
});

test("facility page drops a trailing ZIP already in the address and spaces comma lists", () => {
  const html = renderFacilityPage({
    facility: facility(),
    inspections: [],
    violations: [],
    env: {},
  });
  assert.equal(html.includes("78745 4304 · 78745"), false);
  assert.match(html, /123 MAIN ST AUSTIN TX- 78745 4304/);
  assert.match(html, /Ages Infant, Toddler, Pre-Kindergarten/);
  assert.match(html, /Mon, Tue, Wed, Thu, Fri/);
  assert.match(html, /class="alerts-soon">Email alerts coming soon/);
});

test("facility page still appends ZIP when the address does not include it", () => {
  const html = renderFacilityPage({
    facility: facility({ location_address: "123 Main St", zipcode: "78704" }),
    inspections: [],
    violations: [],
  });
  assert.match(html, /123 Main St · 78704/);
});
