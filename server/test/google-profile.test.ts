import { test } from "node:test";
import assert from "node:assert/strict";
import googleProfile from "../../google-profile.js";
import { fresh, previewRouter } from "../scripts/previewRouter.js";
import { renderFacilityPage } from "../src/pages.js";

const center = {
  operation_name: "A & B #2 Preschool",
  location_address: "100 MAIN ST  AUSTIN TX- 78704 1234",
  city: "Austin",
  zipcode: "78704 1234",
};
test("Google Maps link targets the center and normalizes the Texas address", () => {
  const profile = googleProfile(center)!;
  const url = new URL(profile.href);
  assert.equal(url.origin, "https://www.google.com");
  assert.equal(url.pathname, "/maps/search/");
  assert.equal(url.searchParams.get("api"), "1");
  assert.equal(url.searchParams.get("query"), "A & B #2 Preschool, 100 MAIN ST AUSTIN TX 78704");
  assert.equal(url.searchParams.has("query_place_id"), false);
  assert.ok(googleProfile({ ...center, location_address: null, address_line: "100 Main St" }));
  assert.equal(googleProfile({ ...center, location_address: null }), null);
  assert.equal(googleProfile({ ...center, removed_from_source: true }), null);
});

test("a different campus or business is never pinned as the center's Google profile", () => {
  const listing = { id: "places/example_123", address: "100 Main St, Austin, TX 78704, USA", name: center.operation_name };
  const link = googleProfile(center, listing)!;
  assert.equal(new URL(link.href).searchParams.get("query_place_id"), "example_123");
  for (const other of [{ address: "222 Main St, Austin, TX 78704" }, { name: "Other business" }, { id: "https://example.org" }]) {
    assert.equal(googleProfile(center, { ...listing, ...other })!.href, googleProfile(center)!.href);
  }
});

test("real records have a safe outbound Maps link while the demo stays fictional", () => {
  const state = fresh();
  const row = state.rows[0];
  const page = renderFacilityPage({ ...row, googleListing: undefined, facility: { ...row.facility, community: [] }, env: {} });
  assert.match(page, /class="google-profile" href="https:\/\/www.google.com\/maps\/search\/\?api=1&amp;query=Acorn\+%26\+Finch/);
  assert.match(page, /rel="noopener noreferrer">Find on Google Maps/);
  for (const path of ["/tx/900001", "/demo/profile/900001"]) {
    const response = previewRouter(state, { method: "GET", path, args: {} });
    assert.ok("html" in response && response.status === 200);
    assert.match(response.html, /Google profile demo/);
    assert.doesNotMatch(response.html, /google.com\/maps/);
  }
});

test("distinguish non-ASCII campus names and accept equivalent Unicode spellings", () => {
  const school = { ...center, operation_name: "Pequeños" };
  const place = { id: "school_2", address: "100 Main St, Austin, TX 78704", name: "Pequen\u0303os" };
  assert.match(googleProfile(school, place)!.href, /query_place_id=school_2/);
  for (const [official, candidate] of [["Pequeños", "Peque os"], ["小星星", "小月亮"], ["***", "---"]]) {
    const href = googleProfile({ ...school, operation_name: official }, { ...place, name: candidate })!.href;
    assert.doesNotMatch(href, /query_place_id=/);
  }
});
