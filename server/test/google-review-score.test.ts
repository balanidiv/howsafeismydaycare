import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fresh, previewRouter } from "../scripts/previewRouter.js";
import { submission } from "../src/community.js";
import { gradeFacility } from "../src/grade.js";
import { googleReviewScore, matchedAggregate, type GoogleListing } from "../src/googleReviewScore.js";
import { renderAbout, renderFacilityPage, renderHome } from "../src/pages.js";
import { facilityRecord } from "../src/queries.js";

function sample() {
  const row = fresh().rows[0];
  const listing = row.googleListing;
  assert.ok(listing);
  return {
    row,
    listing,
    grade: () => gradeFacility(row.facility, row.inspections, row.violations, Date.now(), row.googleListing),
  };
}

test("one location average powers the stars, the 15% score, and the sample search result", () => {
  const { row, listing, grade } = sample();
  const result = grade();
  assert.deepEqual(result.scoringReviews, { rating: 4.7, userRatingCount: 38, points: 92.5 });
  const review = result.grade.parts.find((p) => p.name === "Google reviews")!;
  assert.equal(review.weight, 15);
  assert.equal(review.value, 92.5);
  assert.equal(result.grade.score, 90);
  assert.equal(result.grade.letter, "A");
  assert.equal(result.grade.coverage, 95);
  assert.equal(result.grade.provisional, true);
  const html = renderFacilityPage({ ...row, env: {} });
  assert.doesNotMatch(html, /class="review-comparison"|recent reviews|ratingValue|aggregateRating/);
  const preview = renderFacilityPage({ ...row, env: {}, sample: true });
  assert.match(preview, /Without reviews <strong>B · 89\/100/);
  assert.match(preview, /With reviews <strong>A · 90\/100/);
  assert.match(preview, /average 4\.7 out of 5 overall/);
  assert.match(html, /4\.7<span class="sr"> out of five/);
  assert.match(html, /38 reviews on/);
  assert.match(html, /15%<\/td><td>15\.79%<\/td>\s*<td>92\.5/);
  const home = () => renderHome({ q: "Austin", rows: [row], env: {} });
  assert.match(home(), /Provisional grade A/);
  listing.rating = 1;
  assert.equal(grade().grade.coverage, 95, "zero points is still a known score");
  assert.equal(grade().grade.score, 75);
  assert.match(renderFacilityPage({ ...row, env: {} }), /75 \/ 100/);
  assert.match(home(), /Provisional grade C/);
  // Stored records remain independent of a page request.
  assert.equal(facilityRecord(row.facility, row.inspections, row.violations).grade.score, 89);
  delete row.googleListing;
  assert.equal(grade().grade.score, 89);
  assert.equal(grade().grade.coverage, 80);
});

test("a name, street, city or ZIP mismatch never crosses campuses or follows a move", () => {
  const { row, listing } = sample();
  for (const change of [
    { operation_name: "Acorn School" },
    { location_address: "101 Example Grove, Austin, TX 78704" },
    { city: "Dallas" },
    { city: null },
    { zipcode: "78705" },
    { zipcode: null },
    { removed_from_source: true },
  ]) {
    const facility = { ...row.facility, ...change };
    const result = gradeFacility(facility, row.inspections, row.violations, Date.now(), listing);
    assert.equal(result.scoringReviews, null);
    assert.equal(result.grade.parts[3].value, null);
    assert.equal(result.grade.score, 89);
    const html = renderFacilityPage({ ...row, facility, env: {} });
    assert.doesNotMatch(html, /class="stars"|overall Google Maps rating is shown|query_place_id=/);
  }
  const normalized = { ...row.facility, location_address: "100 EXAMPLE GROVE AUSTIN TX- 78704 1234" };
  assert.equal(
    googleReviewScore(normalized, { ...listing, address: listing.address + ", USA" })?.points,
    92.5,
  );
});

test("one or two ratings are visible but cannot change the grade, and volume adds no extra weight", () => {
  const { row, listing, grade } = sample();
  for (const count of [1, 2, 3, 38, 1000000]) {
    listing.userRatingCount = count;
    assert.equal(grade().grade.score, count < 3 ? 89 : 90);
    assert.equal(grade().grade.coverage, count < 3 ? 80 : 95);
    assert.equal(grade().grade.parts[3].value, count < 3 ? null : 92.5);
    const page = renderFacilityPage({ ...row, env: {} });
    assert.match(page, /class="stars"/);
    if (count < 3) assert.match(page, /at least three ratings/);
    if (count === 1) assert.match(page, /1 rating, 3 required/);
  }
  for (const rating of [1, 1.5, 2, 3, 4, 4.7, 5]) {
    listing.rating = rating;
    assert.equal(grade().grade.parts[3].value, rating * 25 - 25);
  }
});

test("invalid provider data cannot be displayed or scored", () => {
  const { row, listing } = sample();
  for (const change of [
    ...[null, undefined, NaN, Infinity, -1, 0, 0.9, 5.1, "4.7", true].map((rating) => ({ rating })),
    ...[null, undefined, NaN, Infinity, -1, 0, 2.5, Number.MAX_SAFE_INTEGER + 1, "38", true].map(
      (userRatingCount) => ({ userRatingCount }),
    ),
    { id: "places/abc" },
    { id: "https://maps.example" },
    { id: "" },
    { id: "a".repeat(256) },
    { name: "" },
    { name: [] },
    { name: null },
    { address: {} },
    { address: null },
  ]) {
    const bad = { ...listing, ...change } as GoogleListing;
    assert.equal(matchedAggregate(row.facility, bad), undefined);
    assert.equal(googleReviewScore(row.facility, bad), null);
  }
});

test("display-only and stored evidence cannot opt a Google rating into the grade", () => {
  const { row, listing, grade } = sample();
  delete listing.useForGrade;
  listing.rating = 1;
  listing.userRatingCount = 10000;
  assert.equal(grade().grade.score, 89);
  const html = renderFacilityPage({ ...row, env: {} });
  assert.match(html, /10,000 reviews on/);
  assert.match(html, /89 \/ 100/);
  assert.match(html, /Google reviews<small>No eligible review data/);
  for (const community of [
    [{ ...listing, useForGrade: true }],
    [{ kind: "google-reviews", scoreUseApproved: true, profile: listing, ratings: [1, 1, 1] }],
    [1, 2, 3].map((i) => ({
      kind: "review",
      stars: 1,
      sourceId: String(i),
      published: new Date().toISOString(),
    })),
  ]) {
    const result = gradeFacility({ ...row.facility, community }, row.inspections, row.violations);
    assert.equal(result.grade.score, 89);
    assert.equal(result.scoringReviews, null);
  }
  const batch = {
    operationId: row.facility.operation_id,
    operationNumber: row.facility.operation_number,
    locationChecked: true,
    reuseApproved: true,
    items: [listing],
  };
  assert.equal(submission.safeParse(batch).success, false);
});

test("the full Google average has no date filter while Texas and Reddit still use exactly 730 days", () => {
  const row = fresh().rows[2];
  const now = Date.now(),
    start = now - 730 * 86400000;
  const at = (t: number) => new Date(t).toISOString();
  for (const item of row.facility.community!) item.published = at(start);
  const inspection = { ...row.inspections[0], violation_found: "No", activity_date: at(start) };
  const read = (date: number) => gradeFacility(row.facility, [inspection], [], date, row.googleListing);
  assert.equal(read(now).grade.coverage, 100);
  assert.equal(read(now + 1).grade.coverage, 15);
  assert.equal(read(now + 1).grade.parts[3].value, 92.5);
  assert.equal(read(now + 1).grade.limit, 79);
  assert.equal(read(now + 1).grade.provisional, true);
});

test("five-star ratings cannot lift the safety caps", () => {
  const { row, listing, grade } = sample();
  listing.rating = 5;
  const incident = row.violations[0];
  incident.standard_risk_level = "High";
  assert.ok(grade().grade.score! <= 89);
  assert.equal(grade().grade.limit, 89);
  incident.corrected_date = null;
  incident.date_correction_verified = null;
  assert.equal(grade().grade.score, 59);
  row.inspections = [];
  row.violations = [];
  assert.equal(grade().grade.score, 79);
  assert.equal(grade().grade.provisional, true);
});

test("the profile demo, grade and guide agree and never infer a distribution", () => {
  const state = fresh();
  const response = previewRouter(state, { method: "GET", path: "/demo/profile/900001", args: {} });
  assert.ok("html" in response);
  assert.match(response.html, /4\.7 out of 5 from 38 fictional reviews/);
  assert.match(response.html, /92\.5 out of 100/);
  assert.match(response.html, /15\.79% of the grade/);
  assert.match(response.html, /With reviews <strong>A · 90\/100/);
  assert.doesNotMatch(response.html, /ratings in the last|>5 stars<|>4 stars<|google\.com\/maps/i);
  const guide = renderAbout({});
  assert.match(guide, /Google reviews.*15%/);
  assert.match(guide, /4\.7 − 1.*92\.5/);
  assert.match(guide, /overall Google Maps rating/);
  assert.doesNotMatch(guide, /one per reviewer|individual star ratings/);
});

test("editing a fictional average updates only that sample, resets cleanly and respects the threshold", () => {
  const state = fresh();
  const change = (rating: string, count: string, path = "/demo/rating") =>
    previewRouter(state, { method: "POST", path, args: { number: "900001", rating, count } });
  const read = () => {
    const page = previewRouter(state, { method: "GET", path: "/tx/900001", args: {} });
    assert.ok("html" in page);
    return page.html;
  };
  assert.deepEqual(change("1", "3"), { redirect: "/demo/profile/900001" });
  assert.match(read(), /75 \/ 100/);
  for (const pair of [
    ["0", "3"],
    ["5.1", "3"],
    ["2.05", "3"],
    ["4.7", "-1"],
    ["4.7", "3.5"],
    ["4.7", "1000000"],
  ]) {
    change(pair[0], pair[1]);
    assert.match(read(), /75 \/ 100/);
  }
  change("5", "2");
  assert.match(read(), /89 \/ 100/);
  assert.match(read(), /at least three ratings/);
  assert.deepEqual(state.rows[2], { ...state.rows[2], googleListing: fresh().rows[2].googleListing });
  change("", "", "/demo/rating/reset");
  assert.match(read(), /90 \/ 100/);
  assert.match(read(), /38 reviews on/);
});
