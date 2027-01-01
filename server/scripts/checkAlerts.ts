// Anonymous, read-only smoke check. Never import the server or its credentials.
import assert from "node:assert/strict";

const origin = new URL(process.argv[2] ?? "https://safedaycares.com");
assert(!origin.username && !origin.password && origin.href === origin.origin + "/", "Use a bare site origin");
assert(origin.protocol === "https:" || ["localhost", "127.0.0.1"].includes(origin.hostname), "Use HTTPS");

async function get(path: string) {
  const response = await fetch(new URL(path, origin), {
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (path.startsWith("/alerts") && !path.endsWith(".js")) {
    assert(response.headers.get("cache-control")?.includes("no-store"), "Account pages must not be cached");
  }
  return response;
}
async function check(label: string, test: () => Promise<void>) {
  try {
    await test();
    console.log("PASS", label);
  } catch (error) {
    console.error("FAIL", label, error instanceof Error ? error.message : "request failed");
    process.exitCode = 1;
  }
}

console.log("Checking", origin.origin);
await check("Web and database", async () => {
  const response = await get("/health");
  const health = await response.json();
  assert(response.ok && health.ok && health.db, "Database unavailable");
});
await check("Fresh statewide snapshot", async () => {
  const response = await get("/ready");
  const { ready, snapshot } = await response.json();
  assert(response.ok && ready && snapshot?.violations_seen > 0, "Check the latest full Texas import");
});
await check("Accounts, worker, imports and alert queue", async () => {
  const response = await get("/ready/alerts");
  const { ready, checks, provider } = await response.json();
  const live = origin.hostname === "safedaycares.com";
  const required = ["accounts", "worker", "imports", "delivery", "reports", ...(live ? ["storage"] : [])];
  const failed = required.filter(key => checks?.[key] !== true);
  if (live && !provider?.configured) failed.push("Resend event signing");
  if (provider?.failed || provider?.unconfirmed) failed.push("Resend delivery receipts");
  assert(response.ok && ready && !failed.length, "Check " + (failed.join(", ") || "worker status"));
});
await check("Google sign-in returns to the selected daycare", async () => {
  const q = "5909- 667";
  const response = await get("/alerts?" + new URLSearchParams({ q }));
  const html = await response.text();
  const link = html.match(/<a [^>]*?\bhref="([^"]+)"[^>]*>Continue with Google<\/a>/)?.[1];
  assert(response.ok && link && html.includes('src="/alerts/client.js"'), "Hosted Google sign-in unavailable");
  const portal = new URL(link.replaceAll("&amp;", "&"));
  assert(portal.protocol === "https:" && portal.pathname === "/sign-in", "Check Clerk sign-in URL");
  if (origin.hostname === "safedaycares.com") {
    assert(portal.origin === "https://accounts.safedaycares.com", "Unexpected sign-in domain");
  }
  const target = new URL(portal.searchParams.get("redirect_url") || "");
  assert(target.origin === origin.origin && target.pathname === "/alerts" && target.searchParams.get("q") === q,
    "Invalid return address");
  const client = await get("/alerts/client.js");
  assert(client.ok && (await client.text()).includes("/alerts/session"), "Account script missing");
});
await check("Free alerts for five daycares with no checkout", async () => {
  for (const path of ["/alerts", "/alerts?notice=returned", "/terms", "/support", "/tx/1109946"]) {
    const response = await get(path);
    assert(response.ok, "Could not load " + path);
    const html = await response.text();
    assert(!/\$10|\/alerts\/upgrade|plus subscription|buy\.stripe\.com|data-plan-href|renews monthly/i.test(html),
      "Old paid signup on " + path);
    if (path.startsWith("/tx/")) {
      assert(html.includes("Get free violation alerts") && html.includes('href="/alerts?q=1109946"'),
        "Daycare follow link missing");
    } else {
      assert(/follow up to 5 daycares/i.test(html) && /free/i.test(html), "Free limit missing on " + path);
    }
  }
});
await check("Signed-out visitor has no account or plan", async () => {
  const response = await get("/alerts/session");
  const session = await response.json();
  assert(response.ok && session.signedIn === false && session.paid === false, "Unexpected guest state");
});
console.log("No sign-in, follow, payment or email attempted. This does not verify inbox delivery.");
