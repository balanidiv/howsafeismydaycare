import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fresh, previewRouter } from "../scripts/previewRouter.js";
import { googleRatings } from "../src/googleRatings.js";
import { renderFacilityPage } from "../src/pages.js";
import { stateDate } from "../src/daycareHistory.js";
import { createApp } from "../src/web.js";

function demo() {
  // Exercise the Maps fallback independently of the scored-review fixture.
  const row = fresh().rows[0];
  row.facility.community = [];
  delete row.googleListing;
  return row;
}
const googleListing = {
  id: "example_123",
  name: "Acorn & Finch Preschool",
  address: "100 Example Grove, Austin, TX 78704, USA",
  rating: 4.7,
  userRatingCount: 38,
};
const env = {
  GOOGLE_PLACES_API_KEY: "fake-server-key",
  GOOGLE_PLACES_BY_OPERATION: JSON.stringify({ 900001: googleListing.id }),
};
const place = {
  ...googleListing,
  displayName: { text: googleListing.name },
  formattedAddress: googleListing.address,
};

test("sample record uses the Texas rubric, the correct visit and an isolated Maps example", () => {
  const result = previewRouter(fresh(), { method: "GET", path: "/tx/900001", args: { q: "Austin" } });
  assert.ok("html" in result);
  assert.match(result.html, /Sample record/);
  assert.match(result.html, /Austin daycares/);
  assert.match(result.html, /90 \/ 100/);
  assert.match(result.html, /38 Google reviews/);
  assert.match(result.html, /92\.5 out of 100 for the 15% review portion/);
  assert.match(result.html, /5 inspections, 1 violation/);
  assert.match(result.html, /details open class="visit"[^>]*1 violation/);
  assert.match(result.html, /The emergency drill log was incomplete\./);
  assert.match(result.html, /Verified by Texas/);
  assert.match(result.html, /href="\/demo\/profile\/900001"/);
  assert.match(result.html, /href="\/alerts\?q=900001"/);
  assert.doesNotMatch(result.html, /google\.com\/maps|application\/ld\+json|href="https:\/\/childcare/);
});

test("only the exact Google location can show verified star fractions and review counts", () => {
  const render = (listing?: typeof googleListing) =>
    renderFacilityPage({ ...demo(), env: {}, googleListing: listing });
  const verified = render(googleListing);
  assert.match(verified, /query_place_id=example_123/);
  assert.match(verified, /38 reviews on/);
  assert.equal(verified.match(/style="width:100%"><svg/g)?.length, 4);
  assert.equal(verified.match(/style="width:70%"><svg/g)?.length, 1);
  assert.doesNotMatch(verified, /ratingValue|"@type":"Review"|Sample record/);
  assert.match(render({ ...googleListing, userRatingCount: 1 }), /1 review on/);
  for (const invalid of [
    { rating: NaN },
    { rating: 0 },
    { rating: 5.01 },
    { userRatingCount: 0 },
    { userRatingCount: 2.5 },
    { name: "Other location" },
    { address: "100 Example Grove, Austin, TX 78705, USA" },
    { id: "https://wrong.test/" },
  ]) {
    const html = render({ ...googleListing, ...invalid });
    assert.doesNotMatch(html, /class="stars"|reviews on/);
    assert.match(html, /www\.google\.com\/maps\/search/);
  }
  const row = fresh().rows[2];
  delete row.googleListing;
  const ordinary = renderFacilityPage({ ...row, env: {} });
  assert.doesNotMatch(ordinary, /class="stars"/, "Community reviews must never become a Google rating");
  assert.match(render(), /Find on Google Maps/);
});

test("history counts all linked findings, labels reports and retains missing, older and pending records", () => {
  const row = demo();
  const [activity] = row.inspections;
  const [violation] = row.violations;
  const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
  row.inspections = [
    { ...activity, activity_id: "old", activity_date: ago(800) },
    { ...activity, activity_id: "due", activity_date: ago(4), violation_found: "Pending" },
    {
      ...activity,
      activity_id: "report",
      activity_date: ago(5),
      activity_type: "REPORT",
      violation_found: "No",
    },
    { ...activity, activity_id: "missing", activity_date: ago(7), violation_found: "Y" },
    { ...activity, activity_id: "invalid", activity_date: null, violation_found: "Y" },
  ];
  row.violations = [
    {
      ...violation,
      activity_id: "report",
      narrative: "<script>unsafe()</script>",
      standard_risk_level: "High",
      corrected_date: null,
      date_correction_verified: null,
    },
    { ...violation, activity_id: "report", narrative: "Second finding" },
    { ...violation, activity_id: "old", narrative: "Older finding" },
    { ...violation, activity_id: "invalid", narrative: "Undated finding" },
  ];
  const html = renderFacilityPage({ ...row, env: {} });
  const timeline = html.split('id="history-view"')[1].split('class="sources"')[0];
  assert.equal(timeline.match(/class="visit"/g)?.length, 3);
  assert.match(timeline, /data-label="[A-Z][a-z]{2} \d{1,2} \d{4}, Report, 2 violations, high risk"/);
  assert.equal(timeline.match(/class="finding"/g)?.length, 2);
  assert.match(timeline, /Result pending/);
  assert.match(timeline, /Texas reported a violation\. Details are missing/);
  assert.doesNotMatch(timeline, /No violations|Older finding|Undated finding|<script>/);
  assert.match(html, /&lt;script&gt;unsafe\(\)&lt;\/script&gt;/);
  assert.match(html, /Older finding/);
  assert.match(html, /Undated finding/);
  assert.match(html, /1 finding has no valid activity date/);
  assert.match(html, /high-risk finding has no correction or verification date/);
  assert.match(html, /2 inspections, 1 other activity, 2 violations with details/);
});

test("Texas dates retain their published day and address formatting keeps the original file", () => {
  assert.equal(stateDate("2026-03-12T00:00:00.000Z"), "Mar 12, 2026");
  assert.equal(stateDate("2026-03-12"), "Mar 12, 2026");
  assert.equal(stateDate("no date"), "not listed");
  const row = demo();
  row.facility.location_address = "100 MAIN ST AUSTIN TX- 78704 4304";
  const html = renderFacilityPage({ ...row, env: {} });
  assert.match(html, />100 Main St, Austin, TX 78704</);
  assert.match(html, /100 MAIN ST AUSTIN TX- 78704 4304/);
});

test("rating lookups require explicit opt-in, an approved ID, a live facility and matching results", async () => {
  let calls = 0;
  const request = async () => {
    calls++;
    return Response.json(place);
  };
  const f = demo().facility;
  for (const settings of [
    {},
    { GOOGLE_PLACES_API_KEY: "only" },
    { GOOGLE_PLACES_BY_OPERATION: env.GOOGLE_PLACES_BY_OPERATION },
    { ...env, GOOGLE_PLACES_BY_OPERATION: '{"900001":"../wrong"}' },
  ]) {
    assert.equal(await googleRatings(settings, request)(f, "local"), undefined);
  }
  const lookup = googleRatings(env, request);
  assert.equal(await lookup({ ...f, removed_from_source: true }, "local"), undefined);
  assert.equal(await lookup({ ...f, operation_number: "900002" }, "local"), undefined);
  assert.equal(calls, 0);
  assert.deepEqual(await lookup(f, "local"), googleListing);
  for (const value of [
    { ...place, id: "other" },
    { ...place, businessStatus: "CLOSED_PERMANENTLY" },
    { ...place, businessStatus: "FUTURE_OPENING" },
    { ...place, displayName: { text: "Other center" } },
    { ...place, formattedAddress: "Elsewhere" },
    { ...place, attributions: [{ provider: "third party" }] },
    {},
    null,
  ]) {
    assert.equal(await googleRatings(env, async () => Response.json(value))(f, "local"), undefined);
  }
  assert.equal(
    await googleRatings(env, async () => {
      throw new Error("timeout");
    })(f, "local"),
    undefined,
  );
  assert.equal(
    await googleRatings(env, async () => new Response(null, { status: 403 }))(f, "local"),
    undefined,
  );
});

test("the web route renders Maps only for a normal page view and serves the complete Ink assets", async () => {
  const row = demo();
  let calls = 0;
  const db = {
    async query(sql: string) {
      return {
        rows: sql.includes("FROM facilities")
          ? [row.facility]
          : sql.includes("FROM inspections")
            ? row.inspections
            : row.violations,
      };
    },
  };
  const requests: string[] = [];
  const app = createApp(env, {
    db: db as never,
    placesFetch: async (input, opts) => {
      calls++;
      requests.push(String(input));
      assert.equal(new Headers(opts?.headers).get("X-Goog-Api-Key"), env.GOOGLE_PLACES_API_KEY);
      assert.equal(opts?.cache, "no-store");
      return Response.json({ ...place, useForGrade: true });
    },
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const url = base + "/tx/900001";
    await fetch(url, { method: "HEAD" });
    await fetch(url, { headers: { "Sec-Purpose": "prefetch" } });
    assert.equal(calls, 0);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") || "", /private, no-store/);
    const html = await response.text();
    assert.match(html, /38 reviews on/);
    assert.match(html, /href="\/daycare.css"/);
    assert.doesNotMatch(html, /fake-server-key|href="\/styles.css"/);
    assert.deepEqual(requests, ["https://places.googleapis.com/v1/places/example_123"]);
    assert.match(html, /89 \/ 100/);
    assert.match(html, /overall Google Maps rating is shown for reference/);
    assert.doesNotMatch(html, /review-comparison|92\.5 out of 100/);
    for (const [path, pattern] of [
      ["/daycare.css", /\.stamp/],
      ["/daycare-client.js", /mountDaycare/],
      ["/fonts/OFL.txt", /SIL OPEN FONT LICENSE/i],
    ] as const) {
      const file = await fetch(base + path);
      assert.equal(file.status, 200);
      assert.match(await file.text(), pattern);
    }
    const font = await fetch(base + "/fonts/allo-variable.woff2");
    assert.equal(font.status, 200);
    assert.equal(
      Buffer.from(await font.arrayBuffer())
        .subarray(0, 4)
        .toString(),
      "wOF2",
    );
    const home = await (await fetch(base + "/about")).text();
    assert.match(home, /href="\/styles.css"/);
    assert.match(home, /allo-variable\.woff2/);
    assert.doesNotMatch(home, /daycare-client|daycare\.css/);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("one server-side Place Details aggregate changes a mapped record without search, prefetch or client control", async () => {
  const row = demo();
  const db = {
    async query(sql: string) {
      return {
        rows: sql.includes("FROM facilities")
          ? [row.facility]
          : sql.includes("FROM inspections")
            ? row.inspections
            : row.violations,
      };
    },
  };
  let mock: unknown = { ...place, reviews: [{ rating: 1, text: "must stay private" }] };
  const requests: {
    url: string;
    key: string | null;
    fields: string | null;
    redirect?: string;
    cache?: string;
  }[] = [];
  const app = createApp(
    { ...env, GOOGLE_PLACES_USE_FOR_GRADE: "true" },
    {
      db: db as never,
      placesFetch: async (input, options) => {
        const headers = new Headers(options?.headers);
        requests.push({
          url: String(input),
          key: headers.get("X-Goog-Api-Key"),
          fields: headers.get("X-Goog-FieldMask"),
          redirect: options?.redirect,
          cache: options?.cache,
        });
        return Response.json(mock);
      },
    },
  );
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const url = base + "/tx/900001?rating=1&userRatingCount=3&place_id=wrong";
    const search = await (await fetch(base + "/?q=Austin")).text();
    assert.match(search, /View grade and record/);
    assert.doesNotMatch(search, /Provisional grade B|fake-server-key|example_123/);
    await fetch(url, { method: "HEAD" });
    await fetch(url, { headers: { purpose: "prefetch" } });
    await fetch(url, { headers: { "sec-purpose": "prefetch;prerender" } });
    await fetch(url, { headers: { "x-moz": "prefetch" } });
    await fetch(url, { headers: { "user-agent": "Slackbot-LinkExpanding 1.0" } });
    await fetch(url, { headers: { "user-agent": "ExampleCrawler" } });
    await fetch(url, { headers: { "sec-fetch-dest": "image" } });
    assert.equal(requests.length, 0);
    const read = async () => (await fetch(url)).text();
    const scored = await read();
    assert.deepEqual(requests, [
      {
        url: "https://places.googleapis.com/v1/places/example_123",
        key: "fake-server-key",
        fields: "id,displayName,formattedAddress,businessStatus,rating,userRatingCount,attributions",
        redirect: "error",
        cache: "no-store",
      },
    ]);
    assert.match(scored, /38 reviews on/);
    assert.match(scored, /90 \/ 100/);
    assert.match(scored, /92\.5 out of 100 for the 15%/);
    assert.doesNotMatch(
      scored,
      /must stay private|fake-server-key|review-comparison|recent reviews|aggregateRating/,
    );
    mock = { ...place, rating: 1, userRatingCount: 3 };
    assert.match(await read(), /75 \/ 100/);
    mock = { ...place, rating: 5, userRatingCount: 2 };
    assert.match(await read(), /89 \/ 100/);
    mock = { ...place, formattedAddress: "200 Example Grove, Austin, TX 78704" };
    const moved = await read();
    assert.match(moved, /89 \/ 100/);
    assert.doesNotMatch(moved, /class="stars"|query_place_id=/);
    assert.equal(requests.length, 4);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("an unverified location or an exhausted per-IP limit cannot incur another Places request", async () => {
  const row = demo();
  let calls = 0;
  const lookup = googleRatings({ ...env, GOOGLE_PLACES_USE_FOR_GRADE: "true" }, async () => {
    calls++;
    return Response.json(place);
  });
  for (const change of [
    { zipcode: null },
    { city: "" },
    { operation_name: null },
    { location_address: null, address_line: null },
    { removed_from_source: true },
  ]) {
    const f = { ...row.facility, ...change };
    assert.equal(lookup.canScore(f), false);
    assert.equal(await lookup(f, "local"), undefined);
  }
  assert.equal(lookup.canScore(row.facility), true);
  for (let i = 0; i < 20; i++) assert.equal((await lookup(row.facility, "local"))?.useForGrade, true);
  assert.equal(await lookup(row.facility, "local"), undefined);
  assert.equal(calls, 20);
  assert.equal((await lookup(row.facility, "other"))?.rating, 4.7);
});
