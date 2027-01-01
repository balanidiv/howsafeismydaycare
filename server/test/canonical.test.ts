import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { canonicalFromEnv, canonicalLocation, isCanonicalExempt } from "../src/canonical.js";
import { llmsTxt, robotsTxt } from "../src/html.js";
import { renderAbout, renderHome } from "../src/pages.js";
import { repoRoot } from "../src/paths.js";
import { buildSitemapIndex } from "../src/sitemap.js";

test("canonicalFromEnv is null when PUBLIC_BASE_URL is unset", () => {
  assert.equal(canonicalFromEnv({}), null);
  assert.equal(canonicalFromEnv({ PUBLIC_BASE_URL: "  " }), null);
});

test("canonicalFromEnv reads host from PUBLIC_BASE_URL", () => {
  const c = canonicalFromEnv({ PUBLIC_BASE_URL: "https://safedaycares.com" });
  assert.deepEqual(c, { origin: "https://safedaycares.com", host: "safedaycares.com" });
});

test("health, mcp, and POST unsubscribe are exempt from the host redirect", () => {
  assert.equal(isCanonicalExempt("/health"), true);
  assert.equal(isCanonicalExempt("/mcp", "POST"), true);
  assert.equal(isCanonicalExempt("/mcp/"), true);
  assert.equal(isCanonicalExempt("/unsubscribe", "POST"), true);
  assert.equal(isCanonicalExempt("/unsubscribe", "GET"), false);
  assert.equal(isCanonicalExempt("/tx/112236"), false);
  assert.equal(isCanonicalExempt("/about"), false);
});

test("canonicalLocation keeps same-origin paths and drops unsafe targets", () => {
  const origin = "https://safedaycares.com";
  assert.equal(
    canonicalLocation(origin, "/tx/112236?notice=hi"),
    "https://safedaycares.com/tx/112236?notice=hi"
  );
  assert.equal(canonicalLocation(origin, "//evil.example/phish"), `${origin}/`);
  assert.equal(canonicalLocation(origin, "@example.com/"), `${origin}/`);
  assert.equal(canonicalLocation(origin, "https://evil.example/"), `${origin}/`);
});

test("robots, llms, and sitemap urls come from PUBLIC_BASE_URL", () => {
  const env = { PUBLIC_BASE_URL: "https://safedaycares.com" };
  const robots = robotsTxt(env);
  const llms = llmsTxt(env);
  const built = buildSitemapIndex(["112236"], env);
  assert.match(llms, /^# Safe Daycares\n/);
  assert.match(robots, /https:\/\/safedaycares\.com\/sitemap\.xml/);
  assert.match(llms, /https:\/\/safedaycares\.com\/tx\/\{operation_number\}/);
  assert.match(built.index, /https:\/\/safedaycares\.com\/sitemaps\/tx-0\.xml/);
  assert.match(built.chunks[0], /https:\/\/safedaycares\.com\/tx\/112236/);
  assert.equal(robots.includes("railway.app"), false);
  assert.equal(llms.includes("github.io"), false);
  assert.equal(built.index.includes("railway.app"), false);
});

test("only the directory homepage includes the configured Search Console tag in its head", () => {
  const env = { GOOGLE_SITE_VERIFICATION: "  Example_ABC-123  " };
  const home = renderHome({ rows: [], env });
  const tag = '<meta name="google-site-verification" content="Example_ABC-123" />';
  assert.ok(home.slice(home.indexOf("<head>"), home.indexOf("</head>")).includes(tag));
  assert.equal(home.match(/google-site-verification/g)?.length, 1);
  assert.doesNotMatch(renderHome({ rows: [], env, q: "Austin" }), /google-site-verification/);
  assert.doesNotMatch(renderHome({ rows: [], env, page: 2 }), /google-site-verification/);
  assert.doesNotMatch(renderAbout(env), /google-site-verification/);
});

test("missing or malformed Search Console values add no markup", () => {
  for (const value of [undefined, "  ", 'bad"><script>injected</script>']) {
    const env = { GOOGLE_SITE_VERIFICATION: value };
    assert.doesNotMatch(renderHome({ rows: [], env }), /google-site-verification|injected/);
  }
});

test("GitHub Pages html stubs redirect to safedaycares.com", () => {
  const root = repoRoot();
  const index = readFileSync(join(root, "index.html"), "utf8");
  const facility = readFileSync(join(root, "facility.html"), "utf8");
  const about = readFileSync(join(root, "about.html"), "utf8");
  for (const html of [index, facility, about]) {
    assert.match(html, /Safe Daycares<\/title>/);
    assert.match(html, /location\.replace/);
    assert.match(html, /rel="canonical"/);
    assert.match(html, /<noscript>[\s\S]*http-equiv="refresh"/i);
    const scriptAt = html.indexOf("<script>");
    const refreshAt = html.search(/http-equiv="refresh"/i);
    assert.ok(scriptAt >= 0 && scriptAt < refreshAt);
  }
  assert.match(index, /URLSearchParams\(location\.search\)\.get\("q"\)/);
  assert.match(facility, /URLSearchParams\(location\.search\)\.get\("id"\)/);
  assert.match(facility, /\/tx\/id\/" \+ encodeURIComponent\(id\)/);
  assert.match(about, /safedaycares\.com\/about/);
});
