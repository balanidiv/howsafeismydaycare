import { test } from "node:test";
import assert from "node:assert/strict";
import { zoomIdentity } from "d3-zoom";
import { clusters } from "../map/client.js";
import { mapPin } from "../src/mapData.js";
import { renderHome } from "../src/pages.js";
import { fresh } from "../scripts/previewRouter.js";
import { previewPins } from "../scripts/mapFixtures.js";

const center = {
  operation_number: "test-id",
  operation_name: "Example",
  operation_type: "Licensed Center",
  zipcode: "78704-0000",
  city: "Austin",
  address_line: "1 Test Street",
  geo: { latitude: "30.25", longitude: "-97.75" },
};

test("only the directory landing page loads the US map, with search as fallback", () => {
  const html = renderHome({ q: "", rows: [] });
  assert.match(html, /U.S. daycare map/);
  assert.match(html, /directory-map.js/);
  assert.match(html, /role="search"/);
  assert.ok(html.indexOf('role="search"') < html.indexOf('class="coverage"'));
  assert.match(html, /href="#results"/);
  assert.match(html, /href="\/\?city=San\+Antonio">San Antonio</);
  assert.doesNotMatch(
    renderHome({ q: "Austin", rows: [] }),
    /directory-map.js/,
  );
  assert.doesNotMatch(
    renderHome({ q: "", page: 2, rows: [] }),
    /directory-map.js/,
  );
});

test("home care uses area markers, centers use plausible locations and missing locations stay unplaced", () => {
  const site = mapPin(center);
  assert.deepEqual(site.point, [-97.75, 30.25]);
  assert.equal(site.precision, "site");
  const home = mapPin({ ...center, operation_type: "Listed Family Home" });
  assert.equal(home.precision, "zip");
  assert.notDeepEqual(home.point, site.point);
  assert.equal(home.zip, "78704");
  assert.ok(!("address_line" in home));
  for (const longitude of ["", "-101", "181", "wrong"]) {
    assert.deepEqual(
      mapPin({ ...center, geo: { ...center.geo, longitude } }).point,
      home.point,
    );
  }
  assert.equal(mapPin({ ...center, zipcode: null }).precision, "city");
  assert.equal(mapPin({ ...center, zipcode: null, city: null }).point, null);
});

test("zoom breaks clusters apart while preserving shared addresses and all demo records", () => {
  const pins = previewPins(fresh().rows);
  assert.equal(pins.length, 16);
  assert.ok(pins.every((pin) => pin.point && pin.precision === "demo"));
  const sites = pins.map((pin, i) => ({
    pin,
    xy: [10 + Math.floor(i / 2), 10] as [number, number],
  }));
  const initial = clusters(sites, zoomIdentity, 400, 400);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].sites.length, 16);
  const zoomed = clusters(sites, zoomIdentity.scale(60), 1200, 800);
  assert.equal(zoomed.length, 8);
  assert.ok(zoomed.every((group) => group.sites.length === 2));
  assert.equal(
    new Set(zoomed.flatMap((g) => g.sites.map((s) => s.pin.id))).size,
    16,
  );
});
