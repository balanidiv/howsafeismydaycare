import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { seed } from "../scripts/previewData.js";
import { filterDirectory, filterProfiles } from "../src/directoryFilters.js";
import { directoryQuery, directorySuffix, hasDirectoryFilters, roundedPoint } from "../src/directoryQuery.js";
import { directorySearch } from "../src/directorySearch.js";
import { renderFacilityPage, renderHome } from "../src/pages.js";
import { mapPin, zipCenter } from "../src/mapData.js";

test("filters and exact cities round-trip in page links, record links and the back link", () => {
  const d = directoryQuery({
    q: "Austin", city: "Austin", near: "78704", radius: "10", age: "infant", hours: "early",
    grade: "A", type: "center", page: "2",
  });
  const suffix = directorySuffix(d);
  assert.equal(suffix, "?city=Austin&near=78704&radius=10&age=infant&type=center&hours=early&grade=A&page=2");
  assert.deepEqual(directoryQuery(Object.fromEntries(new URLSearchParams(suffix))), d);
  const row = seed()[0];
  const html = renderHome({ ...d, rows: [row], nearbyLookup: true, offset: 40, hasNext: true });
  const attr = suffix.replaceAll("&", "&amp;");
  assert.ok(html.includes('href="/tx/900001' + attr + '"'));
  assert.ok(html.includes('rel="next" href="/' + attr.replace("page=2", "page=3") + '"'));
  assert.ok(renderFacilityPage({ ...d, ...row }).includes('href="/' + attr + '"'));
  assert.match(html, /aria-label="Clear location/);
  assert.match(html, /href="\/\?city=Austin&amp;age=infant&amp;type=center&amp;hours=early&amp;grade=A"/);
  assert.match(html, /class="match-details">[^<]*7:30 am – 5:30 pm/);
  assert.doesNotMatch(html, /class="grade-note"/);
  assert.match(renderHome({ ...d, rows: [{ ...row, gradeOnOpen: true }] }), /class="grade-note"/);
  assert.doesNotMatch(html, /directory-map\.js/);
  assert.equal(directoryQuery({ city: "Austin", q: "Houston" }).city, "");
  assert.equal(directoryQuery({ city: "Austin", q: "" }).city, "");
});

test("accept only whitelisted options, valid ZIPs or coarse Texas points", () => {
  for (const bad of ["30.267425,-97.7434", "30.26,-77.29", "123 Main St", '78704"><script>']) {
    const d = directoryQuery({ near: bad });
    assert.equal(d.invalidNear, true);
    assert.equal(directorySuffix(d), "");
    assert(!renderHome({ ...d, rows: [] }).includes(bad));
  }
  const d = directoryQuery({ age: ["infant"], type: "__proto__", hours: "constructor", grade: "E", radius: "123456" });
  assert.equal(hasDirectoryFilters(d), false);
  assert.equal(d.radius, 5);
  const area = directoryQuery({ near: "", origin: "30.27,-97.74", radius: "2" });
  assert.deepEqual(roundedPoint(area.near), [-97.74, 30.27]);
  assert.equal(directorySuffix(area), "?near=30.27%2C-97.74&radius=2");
  assert.equal(directoryQuery({ near: "78704", origin: "30.27,-97.74" }).near, "78704");
  const live = renderHome({ ...area, rows: [], nearbyLookup: true });
  assert.match(live, /directory-client\.js/);
  assert.match(live, /U\.S\. Census Bureau/);
  assert.doesNotMatch(live, /<input[^>]*name="(?:address|near-address)"/);
  assert.doesNotMatch(renderHome({ rows: [] }), /near-address|use-location|directory-client\.js/);
});

test("HHSC hours, age bands and provider types combine without guessing missing fields", () => {
  const f = seed()[0].facility;
  const rows = [
    { ...f, licensed_to_serve_ages: "Infant,Toddler,Pre-Kindergarten,School", hours_of_operation: "07:00 AM-06:00 PM" },
    { ...f, operation_type: "Registered Child-Care Home", hours_of_operation: "06:00 PM-06:30 AM", days_of_operation: "Sat,Sun" },
    { ...f, operation_type: "Listed Family Home", hours_of_operation: null, days_of_operation: null, licensed_to_serve_ages: null },
    { ...f, hours_of_operation: "12:00 AM-11:59 PM" },
    { ...f, hours_of_operation: "12:00 PM-05:30 PM" },
  ].map((facility, i) => ({ facility, i }));
  const find = (query: Parameters<typeof directoryQuery>[0]) =>
    filterProfiles(rows, directoryQuery(query), () => null).map((r) => r.i);
  assert.deepEqual(find({ type: "center", age: "infant", hours: "early" }), [0, 3]);
  assert.deepEqual(find({ type: "registered", age: "pre-k", hours: "weekend" }), [1]);
  assert.deepEqual(find({ age: "school", hours: "evening" }), [0]);
  assert.deepEqual(find({ hours: "overnight" }), [1, 3]);
  assert.deepEqual(find({ type: "listed" }), [2]);
  assert.deepEqual(find({ type: "listed", age: "infant" }), []);
  assert.deepEqual(find({ age: "toddler" }), [0, 1, 3, 4]);
});

test("custom hours cover the full care window, including overnight and after midnight", () => {
  const f = seed()[0].facility;
  const rows = [
    "07:00 AM-06:00 PM", "06:00 PM-06:30 AM", "12:00 AM-11:59 PM",
    "7:30 am to 5:30 pm", "08:00 AM-08:00 AM", null,
  ].map((hours_of_operation, i) => ({ facility: { ...f, hours_of_operation }, i }));
  const find = (dropoff: string, pickup: string) => filterProfiles(rows,
    directoryQuery({ hours: "custom", dropoff, pickup }), () => null).map(row => row.i);
  assert.deepEqual(find("07:00", "18:00"), [0, 2]);
  assert.deepEqual(find("07:30", "17:30"), [0, 2, 3]);
  assert.deepEqual(find("07:30", "18:01"), [2]);
  assert.deepEqual(find("18:00", "06:30"), [1, 2]);
  assert.deepEqual(find("00:00", "06:30"), [1, 2]);
  assert.deepEqual(find("05:30", "07:00"), [2]);
  assert.deepEqual(find("06:30", "06:30"), []);
  const custom = directoryQuery({ hours: "custom", dropoff: "20:30", pickup: "04:00" });
  const suffix = "?hours=custom&dropoff=20%3A30&pickup=04%3A00";
  assert.equal(directorySuffix(custom), suffix);
  assert.equal(directorySuffix({ ...custom, hours: "early" }), "?hours=early");
  assert.equal(directoryQuery({ hours: "custom", dropoff: "24:00" }).dropoff, "07:30");
  const html = renderHome({ ...custom, rows: [] });
  assert.match(html, /8:30 pm – 4:00 am next day/);
  assert.match(html, /name="pickup" type="time" value="04:00"/);
});

test("distance sorts across the whole result set and respects approximate home locations", () => {
  const f = seed()[0].facility;
  const rows = [
    { facility: f, point: [-97.75, 30.275] as [number, number] },
    { facility: f, point: [-97.75, 30.252] as [number, number] },
    { facility: f, point: null },
    { facility: f, point: [-97.75, 30.35] as [number, number] },
  ];
  const found = filterProfiles(rows, directoryQuery({ near: "30.25,-97.75", radius: "2" }), (row) => row.point);
  assert.deepEqual(found.map((row) => row.point), [rows[1].point, rows[0].point]);
  assert.ok(Math.abs(found[0].miles! - 0.138) < 0.001);
  const home = mapPin({ ...f, operation_type: "Listed Family Home", geo: { longitude: "-97.743", latitude: "30.236" } });
  assert.equal(home.precision, "zip");
  assert.deepEqual(home.point, zipCenter("78704"));
  const onMap = [{ ...seed()[0], miles: 0, precision: home.precision }];
  assert.match(renderHome({ near: "78704", rows: onMap }), /Same ZIP area/);
  assert.deepEqual(filterProfiles(rows, { near: "00000" }, (row) => row.point, null), []);
});

test("unscored providers have their own filter and never surface as a C", () => {
  const sample = seed();
  const none = filterDirectory(sample, { grade: "none" }, () => null);
  assert.deepEqual(none.map((r) => r.facility.operation_number), ["900004"]);
  assert.equal(filterDirectory(none, { grade: "C" }, () => null).length, 0);
  assert.ok(filterDirectory(sample, { grade: "A" }, () => null).includes(sample[0]));
  assert.equal(filterDirectory([{ ...sample[0], googleListing: undefined }], { grade: "A" }, () => null).length, 0);
});

test("simultaneous cold searches share a grade read and can retry after a database error", async () => {
  const profile = { operation_id: "12345", revision: "today" };
  let attempts = 0;
  const db = { query: async (sql: string) => {
    if (sql.includes("FROM inspections")) {
      attempts++;
      if (attempts === 1) throw new Error("temporary read error");
      return { rows: [] };
    }
    if (sql.includes("FROM violations")) return { rows: [] };
    assert.match(sql, /FROM facilities/);
    return { rows: [profile] };
  } } as unknown as pg.Pool;
  const search = directorySearch();
  const read = () => search(db, directoryQuery({ grade: "none" }), 0, 41);
  const first = await Promise.allSettled([read(), read(), read()]);
  assert.ok(first.every(r => r.status === "rejected"));
  assert.equal(attempts, 1);
  const recovered = await Promise.all([read(), read(), read()]);
  assert.ok(recovered.every(r => r.matches.length === 1));
  assert.equal(attempts, 2);
  assert.equal((await read()).matches.length, 1);
  assert.equal(attempts, 2);
});

test("SQL search filters before pagination and refreshes changed grades", {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  // A single connection with private temporary tables avoids touching fixtures
  // in concurrent test files. The production schema stays untouched.
  const db = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 1 });
  try {
    await db.query(`
      BEGIN;
      CREATE TEMP TABLE facilities AS SELECT 'TX'::text AS state, n::text AS operation_id,
        (900000 + n)::text AS operation_number, 'Example ' || lpad(n::text,3,'0') AS operation_name,
        'Licensed Center'::text AS operation_type, 'Austin'::text AS city, '78704'::text AS zipcode,
        'Test'::text AS address_line, 'Infant,School'::text AS licensed_to_serve_ages,
        '06:30 AM-06:00 PM'::text AS hours_of_operation, 'Mon,Tue'::text AS days_of_operation,
        '[]'::jsonb AS community, '{}'::jsonb AS raw, false AS removed_from_source, now() AS last_seen
        FROM generate_series(1,90) AS n;
      CREATE TEMP TABLE inspections AS SELECT state, operation_id, operation_id AS activity_id,
        'Inspection'::text AS activity_type, now() - interval '3 days' AS activity_date, 'N'::text AS violation_found,
        removed_from_source FROM facilities WHERE operation_id::int % 2 = 0;
      CREATE TEMP TABLE violations (
        operation_id text, state text, activity_id text, standard_risk_level text,
        corrected_date text, date_correction_verified text, removed_from_source boolean
      );`);
    const search = directorySearch();
    const filters = directoryQuery({ city: "Austin", age: "infant", type: "center", hours: "early", grade: "A" });
    // 45 qualifying results spread evenly across 90 rows.
    const first = await search(db, filters, 0, 41);
    const next = await search(db, filters, 40, 41);
    assert.equal(first.matches.length, 41);
    assert.equal(next.matches.length, 5);
    assert.equal(next.matches[0].facility.operation_id, "82");
    assert.equal(first.matches.at(-1)!.facility.operation_id, next.matches[0].facility.operation_id);
    assert.equal((await search(db, { ...filters, grade: "none" }, 0, 1)).matches[0].facility.operation_id, "1");
    await db.query(`UPDATE pg_temp.inspections SET removed_from_source=true WHERE operation_id='2';
      UPDATE pg_temp.facilities SET last_seen=last_seen + interval '1 day' WHERE operation_id='2'`);
    assert.equal((await search(db, filters, 0, 1)).matches[0].facility.operation_id, "4");
    const near = await search(db, directoryQuery({ near: "78704", radius: "2", grade: "none" }), 0, 41);
    assert.equal(near.matches.length, 41);
    assert.equal(near.matches[0].miles, 0);
    assert.equal(near.matches[0].precision, "zip");
    await db.query(`UPDATE pg_temp.facilities SET raw =
      '{"location_address_geo":{"longitude":"-97.74","latitude":"30.27"}}' WHERE operation_id='1'`);
    const exact = await search(db, directoryQuery({ near: "30.27,-97.74", radius: "2", hours: "custom" }), 0, 1);
    assert.equal(exact.matches[0].facility.operation_id, "1");
    assert.equal(exact.matches[0].precision, "site");
    assert.equal(exact.matches[0].miles, 0);
    const invalid = directoryQuery({ hours: "custom", dropoff: "07:30", pickup: "07:30" });
    assert.match((await search(db, invalid, 0, 41)).error!, /different/);
    assert.match((await search(db, directoryQuery({ near: "00000" }), 0, 41)).error!, /Texas ZIP/);
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
