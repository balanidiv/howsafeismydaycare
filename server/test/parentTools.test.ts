import assert from "node:assert/strict";
import { test } from "node:test";
import { careAges, careDays, hoursOfDay } from "../src/daycareProfile.js";
import { fraction, inspectionTrend, trendPanel } from "../src/inspectionTrend.js";
import { geocodeTexas } from "../src/nearby.js";
import { comparisonIds, renderCompare } from "../src/parentTools.js";
import type { FacilityRow, InspectionRow, ViolationRow } from "../src/queries.js";

const now = Date.parse("2027-01-01T12:00Z");
function activity(daysAgo: number, result: string | null, kind = "Inspection"): InspectionRow {
  return {
    operation_id: "1", activity_id: String(daysAgo), activity_type: kind, violation_found: result,
    activity_date: new Date(now - daysAgo * 86_400_000).toISOString().slice(0,10), raw: {},
  };
}
function finding(id: number, level: string | null = "High"): ViolationRow {
  return { activity_id: String(id), standard_risk_level: level } as ViolationRow;
}

test("two adjacent 365-day windows use the same printed day as Texas, including today's inspections", () => {
  const entries = [
    activity(-1, "Yes"), activity(0, "No"), activity(364, "N"),
    activity(365, "Y"), activity(729, "No"), activity(730, "No"),
  ];
  const t = inspectionTrend(entries, [], now);
  assert.equal(fraction(t.latest), "2 of 2");
  assert.equal(fraction(t.earlier), "1 of 2");
  assert.match(t.summary, /larger/);
  const page = trendPanel(entries, [], now);
  assert.match(page, /Jan 2, 2025 – Jan 1, 2026/);
  assert.match(page, /Jan 2, 2026 – Jan 1, 2027/);
  assert.match(inspectionTrend(entries, [finding(0)], now).summary, /same/);
  assert.match(inspectionTrend(entries, [finding(0), finding(364)], now).summary, /smaller/);
});

test("a linked finding overrides the flag, unknown results and reports never pad the inspection rate", () => {
  const entries = [
    activity(2, "NO"), activity(3, null), activity(4, "Yes", "Report"), activity(5, "No", "Assessment"),
    activity(366, null), activity(367, "Yes"),
  ];
  const findings = [finding(2, "Medium High"), finding(4), finding(366), finding(999)];
  const t = inspectionTrend(entries, findings, now);
  assert.deepEqual(t.latest, { total: 1, clean: 0, unknown: 1, findings: 2, high: 1 });
  assert.equal(fraction(t.earlier), "0 of 2");
  assert.equal(t.comparable, false);
  assert.match(trendPanel(entries, findings, now), /unknown results are excluded/);
  assert.match(inspectionTrend([], [], now).summary, /Too few/);
  assert.equal(fraction(inspectionTrend([], [], now).latest), "No results");
});

test("compare links retain unique operation numbers in order and limit a comparison to three", () => {
  assert.deepEqual(comparisonIds("1, 2- 11,1"), ["1", "2- 11"]);
  assert.deepEqual(comparisonIds("1,2,3"), ["1","2","3"]);
  for (const v of [undefined, ["1", "2"], "1,2,3,4", "<html>", "1,,2", "1,2?", "1234567890123"]) {
    assert.deepEqual(comparisonIds(v), []);
  }
});

test("a comparison uses readable hours and ages, hides private home addresses and escapes names", () => {
  const facility = {
    operation_name: "Maple <School> & Care", operation_type: "Registered Child-Care Home",
    operation_number: "234- 1", operation_id: "303", location_address: "Private street", city: "AUSTIN",
    zipcode: "78704", hours_of_operation: "06:00 AM-06:30 PM", licensed_to_serve_ages: "Infant,Toddler,Pre-Kindergarten",
  } as FacilityRow;
  const html = renderCompare([{ facility, inspections: [], violations: [] }], {});
  assert.match(html, /Maple &lt;School&gt; &amp; Care/);
  assert.doesNotMatch(html, /Private street|<School>/);
  assert.match(html, /Austin 78704/);
  assert.match(html, /234-%201/);
  assert.match(html, /No score/);
  assert.match(html, /Infants to pre-K/);
  assert.equal(careDays("Mon,Tue,Wed,Thu,Fri"), "Weekdays");
  assert.equal(careDays("Sat,Sun"), "Sat, Sun");
  assert.equal(careAges("School"), "School");
  assert.equal(hoursOfDay(facility.hours_of_operation), "6:00 am – 6:30 pm");
  assert.match(renderCompare([], {}, true), /couldn’t be found/);
});

test("a Census address resolves to one rounded Texas point or no result", async () => {
  const match = { addressComponents: { state: "TX" }, coordinates: { x: -97.74353, y: 30.274772 } };
  const resolve = (matches: unknown[]) => geocodeTexas("1100 Congress Ave, Austin TX", async (url, options) => {
    const endpoint = new URL(String(url));
    assert.equal(endpoint.origin, "https://geocoding.geo.census.gov");
    assert.equal(endpoint.searchParams.get("benchmark"), "Public_AR_Current");
    assert.equal(options?.redirect, "error");
    return Response.json({ result: { addressMatches: matches } });
  });
  assert.deepEqual(await resolve([match]), [-97.74, 30.27]);
  assert.equal(await resolve([]), null);
  assert.equal(await resolve([match, match]), null);
  assert.equal(await resolve([{ ...match, addressComponents: { state: "OK" } }]), null);
  assert.equal(await resolve([{ ...match, coordinates: { x: 30, y: -97 } }]), null);
  await assert.rejects(geocodeTexas("123 Example", async () => Response.json({}, { status: 503 })), /unavailable/);
});
