import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSitemapIndex, chunkUrls, facilityUrls, urlsetXml } from "../src/sitemap.js";

test("chunkUrls splits under the 50k sitemap cap", () => {
  const urls = Array.from({ length: 100_001 }, (_, i) => `https://example.test/tx/${i}`);
  const chunks = chunkUrls(urls, 45_000);
  assert.equal(chunks.length, 3);
  assert.ok(chunks.every((c) => c.length < 50_000));
  assert.equal(chunks[0].length, 45_000);
  assert.equal(chunks[2].length, 10_001);
});

test("chunkUrls keeps a tiny list as one chunk", () => {
  assert.deepEqual(chunkUrls(["a", "b"], 45_000), [["a", "b"]]);
});

test("buildSitemapIndex emits an index plus chunked urlsets", () => {
  const numbers = ["100", "200", "300"];
  const built = buildSitemapIndex(numbers, { PUBLIC_BASE_URL: "https://howsafe.example" }, 2);
  assert.match(built.index, /<sitemapindex/);
  assert.match(built.index, /sitemaps\/tx-0\.xml/);
  assert.match(built.index, /sitemaps\/tx-1\.xml/);
  assert.ok(built.chunks.length >= 2);
  assert.ok(built.chunks.every((xml) => xml.includes("<urlset")));
  assert.match(built.chunks.join("\n"), /\/tx\/100/);
});

test("facilityUrls include home, about, and encoded operation numbers", () => {
  const urls = facilityUrls("https://howsafe.example/", ["12 3"]);
  assert.deepEqual(urls.slice(0, 2), ["https://howsafe.example/", "https://howsafe.example/about"]);
  assert.equal(urls[2], "https://howsafe.example/tx/12%203");
});

test("urlsetXml escapes loc values", () => {
  const xml = urlsetXml(["https://x.test/a&b"]);
  assert.match(xml, /a&amp;b/);
});

test("facility JSON-LD is ChildCare with sameAs and no Review/ratingValue", async () => {
  const { renderFacilityPage } = await import("../src/pages.js");
  const html = renderFacilityPage({
    facility: {
      operation_id: "95997",
      operation_number: "112236",
      operation_name: "Example Care",
      operation_type: "Licensed Center",
      operation_status: "Y",
      temporarily_closed: "NO",
      address_line: "1 Main",
      location_address: "1 Main Austin TX",
      city: "AUSTIN",
      county: "TRAVIS",
      zipcode: "78701",
      phone_number: null,
      total_capacity: "10",
      licensed_to_serve_ages: "Infant",
      hours_of_operation: null,
      days_of_operation: null,
      type_of_issuance: null,
      issuance_date: null,
      adverse_action: "NO",
      corrective_action: "NO",
      website_address: null,
      source_url: null,
      raw: { operation_status: "Y", temporarily_closed: "NO" },
      content_hash: "x",
      removed_from_source: false,
    },
    inspections: [],
    violations: [],
    env: { PUBLIC_BASE_URL: "https://howsafe.example" },
  });
  assert.match(html, /"@type":"ChildCare"/);
  assert.match(html, /rel="canonical" href="https:\/\/howsafe.example\/tx\/112236"/);
  assert.match(html, /"url":"https:\/\/howsafe.example\/tx\/112236"/);
  assert.match(html, /sameAs/);
  assert.match(html, /grade is ours, not the state's/i);
  assert.equal(html.includes("ratingValue"), false);
  assert.equal(html.includes('"@type":"Review"'), false);
  assert.equal(html.includes("gtag"), false);
  assert.equal(html.includes("googletagmanager"), false);
});

test("facility page maps notice codes and ignores free-text notice", async () => {
  const { renderFacilityPage } = await import("../src/pages.js");
  const facility = {
    operation_id: "95997",
    operation_number: "112236",
    operation_name: "Example Care",
    operation_type: "Licensed Center",
    operation_status: "Y",
    temporarily_closed: "NO",
    address_line: "1 Main",
    location_address: "1 Main Austin TX",
    city: "AUSTIN",
    county: "TRAVIS",
    zipcode: "78701",
    phone_number: null,
    total_capacity: "10",
    licensed_to_serve_ages: "Infant",
    hours_of_operation: null,
    days_of_operation: null,
    type_of_issuance: null,
    issuance_date: null,
    adverse_action: "NO",
    corrective_action: "NO",
    website_address: null,
    source_url: null,
    raw: { operation_status: "Y", temporarily_closed: "NO" },
    content_hash: "x",
    removed_from_source: false,
  };
  const ok = renderFacilityPage({
    facility,
    inspections: [],
    violations: [],
    notice: "confirm_sent",
  });
  assert.match(ok, /Check your email to confirm alerts/);
  const junk = renderFacilityPage({
    facility,
    inspections: [],
    violations: [],
    notice: "pwned-script-alert",
  });
  assert.equal(junk.includes("pwned-script-alert"), false);
});

test("removed facility page stays up with a banner, gray grade, and no subscribe form", async () => {
  const { renderFacilityPage } = await import("../src/pages.js");
  const html = renderFacilityPage({
    facility: {
      operation_id: "95997",
      operation_number: "112236",
      operation_name: "Example Care",
      operation_type: "Licensed Center",
      operation_status: "Y",
      temporarily_closed: "NO",
      address_line: "1 Main",
      location_address: "1 Main Austin TX",
      city: "AUSTIN",
      county: "TRAVIS",
      zipcode: "78701",
      phone_number: null,
      total_capacity: "10",
      licensed_to_serve_ages: "Infant",
      hours_of_operation: null,
      days_of_operation: null,
      type_of_issuance: null,
      issuance_date: null,
      adverse_action: "NO",
      corrective_action: "NO",
      website_address: null,
      source_url: null,
      raw: { operation_status: "Y", temporarily_closed: "NO" },
      content_hash: "x",
      removed_from_source: true,
      last_seen: "2026-05-01T12:00:00.000Z",
    },
    inspections: [],
    violations: [],
    env: { RESEND_API_KEY: "re_x", ALERTS_FROM: "a@b.c", TOKEN_SECRET: "s" },
  });
  assert.match(html, /No longer in Texas records as of/);
  assert.match(html, /Last known record below/);
  assert.match(html, /g-closed/);
  assert.match(html, /Alerts are unavailable because this facility is no longer in Texas records/);
  assert.equal(html.includes('name="email"'), false);
});
