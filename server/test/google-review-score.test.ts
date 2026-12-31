import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fresh, previewRouter } from "../scripts/previewRouter.js";
import { submission, type GoogleReviewBatch } from "../src/community.js";
import { gradeFacility } from "../src/grade.js";
import { googleReviewScore } from "../src/googleReviewScore.js";
import { renderAbout, renderFacilityPage, renderHome } from "../src/pages.js";
import { facilityRecord } from "../src/queries.js";

function sample() {
  const row = fresh().rows[0];
  const reviews = row.facility.community?.find((item) => item.kind === "google-reviews");
  assert.ok(reviews);
  return { row, reviews, grade: () => gradeFacility(row.facility, row.inspections, row.violations) };
}

test("the 15% score uses the same underlying Google reviews as the stars, before rounding", () => {
  const { row, reviews, grade } = sample();
  const result = grade();
  assert.equal(result.scoringReviews?.rating, 179 / 38);
  assert.equal(result.scoringReviews?.userRatingCount, 38);
  assert.deepEqual(result.scoringReviews?.distribution, [0, 0, 1, 9, 28]);
  const review = result.grade.parts.find((p) => p.name === "Google reviews")!;
  assert.equal(review.weight, 15);
  assert.equal(review.value, (25 * (179 - 38)) / 38);
  assert.equal(result.grade.score, 90);
  assert.equal(result.grade.letter, "A");
  assert.equal(result.grade.coverage, 95);
  assert.equal(result.grade.provisional, true);
  const html = renderFacilityPage({ ...row, env: {} });
  assert.doesNotMatch(html, /class="review-comparison"/);
  const preview = renderFacilityPage({ ...row, env: {}, sample: true });
  assert.match(preview, /Without reviews <strong>B · 89\/100/);
  assert.match(preview, /With reviews <strong>A · 90\/100/);
  assert.match(preview, /averaged 4\.71 stars/);
  assert.match(html, /4\.7<span class="sr"> out of five/);
  assert.match(html, /38 recent reviews on/);
  assert.match(html, /15%<\/td><td>15\.79%<\/td>\s*<td>92\.8/);
  assert.doesNotMatch(html, /demo-parent-|sample-rating-|https:\/\/example.test\/900001\/review/);
  assert.match(renderHome({ q: "Austin", rows: [row], env: {} }), /Provisional grade A/);
  assert.equal(facilityRecord(row.facility, row.inspections, row.violations).grade.score, 90);
  // Change the input, not any UI text. The lookup, record and score must all follow it.
  reviews.ratings.forEach((r) => (r.stars = 1));
  assert.equal(grade().grade.coverage, 95, "zero points is still a known score");
  assert.equal(grade().grade.score, 75);
  assert.match(renderFacilityPage({ ...row, env: {} }), /75 \/ 100/);
  assert.match(renderHome({ q: "Austin", rows: [row], env: {} }), /Provisional grade C/);
  assert.equal(facilityRecord(row.facility, row.inspections, row.violations).grade.score, 75);
  row.facility.community = [];
  assert.equal(grade().grade.score, 89);
  assert.equal(grade().grade.coverage, 80);
});

test("a name, street, city or ZIP mismatch never crosses campuses or follows a move", () => {
  const { row, reviews } = sample();
  for (const change of [
    { operation_name: "Acorn School" },
    { location_address: "101 Example Grove, Austin, TX 78704" },
    { city: "Dallas" },
    { city: null },
    { zipcode: "78705" },
    { zipcode: null },
    { removed_from_source: true },
  ]) {
    const result = gradeFacility({ ...row.facility, ...change }, row.inspections, row.violations);
    assert.equal(result.scoringReviews, null);
    assert.equal(result.grade.parts[3].value, null);
    assert.equal(result.grade.score, 89);
  }
  const ambiguous = gradeFacility(
    { ...row.facility, community: [reviews, reviews] },
    row.inspections,
    row.violations,
  );
  assert.equal(ambiguous.scoringReviews, null);
});

test("the exact 730 day boundary, distinct contributors, and three-review minimum are enforced", () => {
  const { row, reviews } = sample();
  const now = Date.now(),
    start = now - 730 * 86400000;
  const at = (date: number) => new Date(date).toISOString();
  reviews.ratings = reviews.ratings.slice(0, 5);
  const score = () => googleReviewScore(row.facility, [reviews], start, now);
  [start - 1, now + 1, start, now, now - 1].forEach((time, i) => (reviews.ratings[i].published = at(time)));
  assert.equal(score()?.userRatingCount, 3);
  assert.equal(score()?.points, 100);
  reviews.ratings[4].published = at(start - 100);
  assert.equal(score()?.userRatingCount, 2);
  assert.equal(score()?.points, null);
  reviews.ratings[3].contributorKey = reviews.ratings[2].contributorKey;
  assert.equal(score(), null);
});

test("untagged reviews, aggregate Places ratings and non-approved exports cannot affect a grade", () => {
  const { row, reviews } = sample();
  const listing = { ...reviews.profile, rating: 1, userRatingCount: 10000 };
  for (const community of [
    [{ ...reviews, scoreUseApproved: false }],
    [listing],
    reviews.ratings.map((r) => ({ ...r, kind: "review" })),
  ]) {
    const result = gradeFacility({ ...row.facility, community }, row.inspections, row.violations);
    assert.equal(result.grade.score, 89);
    assert.equal(result.scoringReviews, null);
  }
  row.facility.community = [];
  const html = renderFacilityPage({ ...row, env: {}, googleListing: listing });
  assert.match(html, /10,000 reviews on/);
  assert.match(html, /89 \/ 100/);
  assert.match(html, /Google reviews<small>No eligible review data/);
});

test("five-star ratings cannot lift the safety caps", () => {
  const { row, reviews, grade } = sample();
  reviews.ratings.forEach((r) => (r.stars = 5));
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

test("review import validates provenance and privacy before it writes anything", () => {
  const { row, reviews } = sample();
  const batch = (group: unknown) => ({
    operationNumber: row.facility.operation_number,
    operationId: row.facility.operation_id,
    locationChecked: true,
    reuseApproved: true,
    items: [group],
  });
  const valid = batch(reviews);
  assert.equal(submission.safeParse(valid).success, true);
  const { ratings } = reviews;
  const altered = (change: object): GoogleReviewBatch => ({
    ...reviews,
    ratings: [...ratings.slice(1), { ...ratings[0], ...change }],
  });
  for (const bad of [
    { ...valid, items: [reviews, reviews] },
    { ...valid, reuseApproved: false },
    { ...valid, locationChecked: false },
    batch({ ...reviews, scoreUseApproved: false }),
    batch({ ...reviews, profile: { ...reviews.profile, id: "https://elsewhere.test/" } }),
    batch(altered({ url: ratings[1].url })),
    batch(altered({ url: ratings[1].url + "/#fragment" })),
    batch(altered({ contributorKey: ratings[1].contributorKey })),
    batch(altered({ sourceId: ratings[1].sourceId })),
    batch(altered({ stars: 4.5 })),
    batch(altered({ stars: 6 })),
    batch(altered({ stars: 0 })),
    batch(altered({ reviewerName: "Private" })),
    batch(altered({ text: "Review body" })),
    batch(altered({ published: new Date(Date.now() + 86400000).toISOString() })),
    batch(altered({ url: "https://user:pw@example.org/review" })),
    batch(altered({ url: "https://" })),
    batch(altered({ url: "http://example.org/insecure" })),
  ])
    assert.equal(submission.safeParse(bad).success, false);
});

test("sample profile, grade and public guide agree about the review source", () => {
  const state = fresh();
  const page = previewRouter(state, { method: "GET", path: "/demo/profile/900001", args: {} });
  assert.ok("html" in page);
  assert.match(page.html, /4\.7 out of 5 from 38 fictional reviews/);
  assert.match(page.html, /92\.8 out of 100/);
  assert.match(page.html, /15\.79% of the available weight/);
  assert.match(page.html, /With reviews <strong>A · 90\/100/);
  assert.doesNotMatch(page.html, /demo-parent-|sample-rating-|example\.test\/900001\/review/);
  assert.match(renderAbout({}), /15% Google reviews|Google reviews.*15%/);
});

test("one or two reviews show the ratings without changing the grade", () => {
  const { row, reviews, grade } = sample();
  for (const count of [2, 1]) {
    reviews.ratings.length = count;
    assert.equal(grade().grade.score, 89);
    assert.equal(grade().grade.coverage, 80);
    const result = renderFacilityPage({ ...row, env: {} });
    assert.ok(result.includes(count + " recent " + (count === 1 ? "review" : "reviews") + " on"));
    assert.ok(result.includes(count + " eligible, 3 required"));
    assert.match(result, /These stars do not affect the grade/);
  }
});
