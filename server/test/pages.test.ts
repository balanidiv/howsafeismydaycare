import assert from "node:assert/strict";
import { test } from "node:test";
import { dashboard } from "../src/alertPages.js";
import { renderFacilityPage, renderHome } from "../src/pages.js";
import { facilityRecord, type FacilityRow, type InspectionRow, type ViolationRow } from "../src/queries.js";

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

test("home cards put View record after the violation summary and use singular grammar", () => {
  const html = renderHome({
    env:{}, q: "Example",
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
  assert.ok(driverAt >= 0 && learnAt > driverAt, "View record follows the driver line in DOM order");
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
  assert.match(html, /123 Main St, 78704/);
});

test("empty searches explain coverage and escape the search text", () => {
  const empty = renderHome({ q: '<script>"', rows: [] });
  assert.match(empty, /No Texas matches for “&lt;script&gt;&quot;”/);
  assert.match(empty, /cover Texas only/);
  assert.match(empty, /Search the official Texas directory/);
  assert.doesNotMatch(empty, /<script>|rel="next"|Showing /);
  const expired = renderHome({ q: "A & B", rows: [], page: 3, offset: 80 });
  assert.match(expired, /href="\/\?q=A\+%26\+B">Back to the first page/);
  assert.doesNotMatch(expired, /No Texas matches|Showing /);
});

test("result navigation and facility breadcrumbs preserve a search safely", () => {
  const row = { facility: facility(), inspections: [], violations: [] };
  const context = { q: "A & B+?", page: 2 };
  const html = renderHome({ ...context, rows: [row], offset: 40, hasNext: true });
  assert.ok(html.includes('rel="prev" href="/?q=A+%26+B%2B%3F"'));
  assert.ok(html.includes('rel="next" href="/?q=A+%26+B%2B%3F&amp;page=3"'));
  assert.ok(html.includes('href="/tx/112236?q=A+%26+B%2B%3F&amp;page=2"'));
  const detail = renderFacilityPage({ ...context, ...row });
  assert.ok(detail.includes('href="/?q=A+%26+B%2B%3F&amp;page=2">Back to results'));
  const initial = renderHome({ q: "", rows: [row] });
  assert.match(initial, /<h2>Austin daycares<\/h2>/);
  assert.match(initial, />1 match</);
  assert.match(initial, /How we grade/);
  assert.match(initial, /grade-tile/);
  assert.doesNotMatch(initial, /rel="next"|rel="prev"/);
});

test("city filters survive paging, records, empty pages and HTML escaping", () => {
  const row = { facility: facility({ city: "SAN ANTONIO" }), inspections: [], violations: [] };
  const context = { city: "San Antonio", page: 2 };
  const html = renderHome({ ...context, rows: [row], hasNext: true });
  assert.ok(html.includes('rel="prev" href="/?city=San+Antonio"'));
  assert.ok(html.includes('rel="next" href="/?city=San+Antonio&amp;page=3"'));
  assert.ok(html.includes('href="/tx/112236?city=San+Antonio&amp;page=2"'));
  const detail = renderFacilityPage({ ...row, ...context });
  assert.ok(detail.includes('href="/?city=San+Antonio&amp;page=2">San Antonio daycares'));
  const empty = renderHome({ ...context, rows: [] });
  assert.ok(empty.includes('href="/?city=San+Antonio">Back to the first page'));
  const unusual = renderHome({ city: 'A & "<tag>', rows: [row] });
  assert.match(unusual, /A &amp; &quot;&lt;tag&gt; daycares/);
  assert.doesNotMatch(unusual, /<tag>/);
});

test("Ink directory and records share navigation, the Allo font and the same grades", () => {
  const inspectionToday = { ...inspection, activity_date: new Date().toISOString(), violation_found: "N" };
  const row = { facility: facility(), inspections: [inspectionToday], violations: [] };
  const detail = renderFacilityPage({ ...row, env: {} });
  for (const q of ["", "Austin"]) {
    const html = renderHome({ q, rows: [row, row], env: {} });
    const nav = /<header class="main-head">[\s\S]*?<\/header>/;
    assert.match(html, nav);
    assert.equal(html.match(nav)?.[0], detail.match(nav)?.[0]);
    assert.match(html, /rel="preload" href="\/fonts\/allo-variable.woff2"/);
    assert.match(html, /<label for="q">Name, city, ZIP or operation number<\/label>/);
    assert.equal(html.match(/class="stamp /g)?.length, 2);
    assert.equal(html.match(/id="directory-seal"/g)?.length, 1);
    assert.equal(html.match(/href="#directory-seal"/g)?.length, 2);
    const grade = /class="grade".*?>([A-F])<\/text>\s*<text class="points".*?>(\d+ \/ 100)<\/text>/;
    assert.match(html, grade);
    assert.deepEqual(html.match(grade)?.slice(1), detail.match(grade)?.slice(1));
    assert.doesNotMatch(html, /grade-arc|schoolhouse|daycare-client.js/);
    assert.match(html, /123 Main St, Austin, TX 78745/);
  }
});

test("directory keeps residential streets private and leaves live review grades to the record", () => {
  const home = facility({ operation_type: "Licensed Child-Care Home" });
  const row = { facility: home, inspections: [inspection], violations: [], gradeOnOpen: true };
  const html = renderHome({ q: "78745", rows: [row] });
  assert.match(html, /Austin, TX 78745/);
  assert.match(html, /View grade and record/);
  assert.doesNotMatch(html, /123 Main|1 Main|class="stamp |class="directory-grade"/i);
});

test("home records, structured data, Maps queries and alert lists omit streets and ZIP extensions", () => {
  for (const type of ["Licensed Child-Care Home", "Registered Child-Care Home", "Listed Family Home"]) {
    const home = facility({ operation_type: type });
    const html = renderFacilityPage({ env: {}, facility: home, inspections: [inspection], violations: [] });
    assert.match(html, /Austin, TX 78745/);
    assert.match(html, /operationId=95997/);
    assert.match(html, /Find on Google Maps/);
    assert.doesNotMatch(html, /streetAddress|123[+ ]MAIN|1[+ ]MAIN|4304/i);
    const maps = /class="google-profile" href="([^"]+)"/.exec(html)?.[1];
    assert.ok(maps);
    assert.equal(new URL(maps.replaceAll("&amp;", "&")).searchParams.get("query"), "Example Care, Austin, TX 78745");
    const record = facilityRecord(home, [inspection], []);
    assert.equal(record.address, null);
    assert.equal(record.zip, "78745");
    const alerts = dashboard({
      env: {}, account: { id: "user", email: "test@example.org", paid: false, customer: false,
        delivery: "email", verifying: false, phone: null },
      saved: [home], results: [home], q: "Example", page: 1, updates: [], notice: "",
    });
    assert.match(alerts, /Austin, TX 78745 · Operation #112236/);
    assert.doesNotMatch(alerts, /123 MAIN|1 MAIN|4304/i);
  }
  const center = facility();
  const html = renderFacilityPage({ env: {}, facility: center, inspections: [inspection], violations: [] });
  assert.match(html, /"streetAddress":"1 Main"/);
  assert.match(html, /123 Main St, Austin, TX 78745/);
  assert.equal(facilityRecord(center, [], []).address, center.location_address);
});

test("neither page awards an A without a recent inspection", () => {
  const record = {
    env:{}, facility: facility(), violations: [],
    inspections: [{ ...inspection, activity_type: "INVESTIGATION" }],
  };
  for (const html of [renderHome({ env:record.env, q: "", rows: [record] }), renderFacilityPage(record)]) {
    assert.match(html, /No dated inspection in the last 24 months/);
    assert.doesNotMatch(html, /No severe in 24 months|Last inspection |g-A"/);
  }
  const dated = { ...record, inspections: [{ ...inspection, activity_date: new Date(Date.now()-86400000).toISOString(), raw: {activity_type:"INSPECTION",activity_date:new Date(Date.now()-86400000).toISOString()} }] };
  for (const html of [renderHome({ env:{}, q: "", rows: [dated] }), renderFacilityPage(dated)]) {
    assert.match(html, /Last inspection [A-Z]/);
    assert.doesNotMatch(html, /No dated inspection/);
  }
});

test("temporary closures override the operating flag, even if HHSC says Y",()=>{
  const site = facility({temporarily_closed:"YES",raw:{operation_status:"Y",temporarily_closed:"YES"}});
  const row = {facility:site,inspections:[],violations:[]};
  for (const html of [renderHome({q:"",rows:[row]}),renderFacilityPage(row)]){
    assert.match(html,/Temporarily closed/);
    assert.doesNotMatch(html,/>Open<\/b>/);
  }
});

test("a stale inspection or a high finding without an activity cannot earn an A",()=>{
  const recent = new Date(Date.now()-86400000).toISOString();
  const stale = new Date(Date.now()-800*86400000).toISOString();
  for(const date of [recent,stale]){
    const row = {facility:facility(),inspections:[{...inspection,activity_date:date,
      raw:{activity_type:"INSPECTION",activity_date:date,activity_id:"a1"}}],
      violations:date===recent?[{...severe,raw:{activity_id:"other",standard_risk_level:"High"}}]:[]};
    assert.match(renderFacilityPage({...row,env:{}}), date === recent ? /Provisional grade/ : /No score/);
    assert.doesNotMatch(renderHome({q:"",rows:[row]}),/g-A"/);
  }
});

test("graded pages distinguish correction dates from verification",()=>{
  const html=renderFacilityPage({facility:facility(),inspections:[inspection],violations:[severe]});
  assert.match(html,/grade-tile/);
  assert.match(html,/State risk level High/);
  assert.match(html,/Verification date not listed/);
});

test("a date warning distinguishes a reversed record from a same-day correction", () => {
  const render = (corrected: string | null, verified: string | null) => renderFacilityPage({
    facility: facility(),
    inspections: [{ ...inspection, activity_date: "2026-04-01T15:30:00.000" }],
    violations: [{ ...severe, corrected_date: corrected, date_correction_verified: verified }],
  });
  assert.match(render("2026-04-08", "2026-04-06"), /verification before the correction date/);
  assert.match(render("2026-03-31", null), /before the activity date/);
  assert.doesNotMatch(render("2026-04-01T00:00:00.000", "2026-04-01"), /class="date-note"/);
  assert.doesNotMatch(render(null, "2026-04-13"), /class="date-note"/);
  assert.doesNotMatch(render("2026-04-02", "2026-04-20"), /class="date-note"/);
});

test("unscored daycares show no score in search and explain unavailable sources", () => {
  const row = { facility: facility(), inspections: [], violations: [] };
  const search = renderHome({ env: {}, q: "Example", rows: [row] });
  assert.match(search, /aria-label="No score available"/);
  assert.match(search, /Limited data/);
  assert.doesNotMatch(search, />C<\/text>|0 out of 100/);
  const detail = renderFacilityPage({ ...row, env: {} });
  assert.match(detail, /enough evidence to calculate a grade/);
  assert.doesNotMatch(detail, /C is a placeholder|>C<\/text>|g-C\b/);
  assert.match(detail, /No score/);
  assert.equal(detail.match(/>Unavailable</g)?.length, 5);
  assert.doesNotMatch(detail, /NaN|Infinity|0 out of 100/);
});

test("the alert dashboard offers a follow action only when there is room", () => {
  const env = {
    RESEND_API_KEY: "test", ALERTS_FROM: "test@example.org", TOKEN_SECRET: "test",
    STRIPE_PRICE_ID: "test", STRIPE_WEBHOOK_SECRET: "test", STRIPE_SECRET_KEY: "test",
  };
  function show(paid: boolean, count: number) {
    return dashboard({
      env,
      account: {
        id: "user", email: "parent@example.org", paid, customer: paid,
        delivery: "email", verifying: false, phone: null,
      },
      saved: Array.from({ length: count }, (_, i) => facility({ operation_number: String(i) })),
      q: "Example", results: [facility()], page: 1, updates: [], notice: "",
    });
  }
  for (const paid of [false, true]) {
    for (let i = 0; i < 5; i++) {
      const html = show(paid, i);
      assert.match(html, /action="\/alerts\/add"/);
      assert.doesNotMatch(html, /upgrade|\$10|free spot|mobile number|buy\.stripe\.com/i);
      if (!paid) assert.doesNotMatch(html, /billing|Stripe|Plus/);
    }
    const full = show(paid, 5);
    assert.match(full, /Remove one/);
    assert.doesNotMatch(full, /action="\/alerts\/(add|upgrade)"/);
  }
});

test("an inspection flagged before the finding arrives does not claim zero violations", () => {
  const now = Date.now();
  const row = {
    facility: facility(),
    inspections: [
      { ...inspection, activity_id: "future", activity_date: new Date(now + 86400000).toISOString() },
      { ...inspection, activity_date: new Date(now - 86400000).toISOString() },
    ],
    violations: [],
  };
  const home = renderHome({ q: "", rows: [row], env: {} });
  const detail = renderFacilityPage({ ...row, env: {} });
  for (const html of [home, detail]) {
    assert.match(html, /A reported violation has no linked finding/);
    assert.doesNotMatch(html, /0 violations in the last/);
    assert.ok(html.includes("Last inspection " + new Date(now - 86400000).toLocaleDateString(
      "en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" },
    )));
  }
  assert.match(detail, /future date/);
});
