import assert from "node:assert/strict";
import test from "node:test";
import { fresh, previewRouter } from "./previewRouter.js";

test("Safe Daycares is consistent across page titles, navigation, grading and alerts", () => {
  const state = fresh();
  for (const path of ["/", "/tx/900001", "/alerts", "/terms", "/privacy", "/support", "/about"]) {
    const result = previewRouter(state, { method: "GET", path, args: {} });
    assert.ok("html" in result);
    const { html } = result;
    assert.match(html, /<title>(?:[^<]+ · )?Safe Daycares<\/title>/);
    assert.match(html, /property="og:site_name" content="Safe Daycares"/);
    assert.match(html, /aria-label="Safe Daycares home"/);
    assert.match(html, /<\/svg>Safe Daycares<\/span>/);
    assert.match(html, /Safe Daycares grades are independent/);
    if (path === "/") assert.match(html, /"@type":"WebSite","name":"Safe Daycares"/);
    if (path === "/tx/900001") {
      assert.match(html, />SAFE DAYCARES<\/textPath>/);
      assert.match(html, /aria-label="Safe Daycares grade details"/);
    }
  }
});

test("preview pages use isolated local sign-in and escaped search", () => {
  const state = fresh();
  for (const [path, q, expected] of [
    ["/", "<script>", "&lt;script&gt;"],
    ["/", "78704", "Acorn &amp; Finch"],
    ["/tx/900001", "", "Fictional record"],
    ["/alerts", "900001", "/demo/google?q=900001"],
  ]) {
    const result = previewRouter(state, { method: "GET", path, args: { q } });
    assert.ok("html" in result && result.html.includes(expected), path);
    assert.doesNotMatch(result.html, /href="https:\/\/preview\.invalid/);
  }
});

test("five free demo follows, email preview and unsubscribe survive a JSON round-trip", () => {
  let state = fresh();
  function post(path: string, number = "") {
    state = JSON.parse(JSON.stringify(state));
    return previewRouter(state, { method: "POST", path, args: { number } });
  }
  const add = (i: number) => post("/alerts/add", String(900000 + i));
  add(1);
  assert.equal(state.saved.length, 0);
  post("/demo/google");
  add(1);
  for (let i = 2; i <= 5; i++) add(i);
  assert.equal(state.saved.length, 5);
  assert.deepEqual(add(6), { redirect: "/alerts?notice=full" });
  assert.equal(state.saved.length, 5);
  assert.deepEqual(add(5), { redirect: "/alerts?notice=already" });
  const page = previewRouter(state, { method: "GET", path: "/alerts", args: { q: "900006" } });
  assert.ok("html" in page);
  assert.doesNotMatch(page.html, /\$10|stripe|checkout|plus|upgrade|\/alerts\/add/i);
  post("/alerts/remove", "900001");
  assert.deepEqual(add(6), { redirect: "/alerts?notice=added" });
  post("/demo/violation", "900001");
  assert.equal(state.updates.length, 0);
  post("/demo/violation", "900002");
  assert.equal(state.updates.length, 1);
  const preview = previewRouter(state, {
    method: "GET",
    path: "/demo/email",
    args: {},
  });
  assert.ok("html" in preview);
  assert.match(preview.html, /href="\/tx\/900002"/);
  assert.match(preview.html, /href="\/unsubscribe"/);
  assert.ok(preview.html.includes(state.rows[1].violations[0].narrative!));
  post("/unsubscribe");
  assert.equal(state.saved.length, 0);
  post("/demo/reset");
  assert.equal(state.signedIn, false);
});
