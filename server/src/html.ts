import { icon, wordmark } from "./daycareIcons.js";
import {
  HHSC_SEARCH,
  SITE_NAME,
  accountsConfigured,
  clerkFrontend,
  hostedAccounts,
  smsConfigured,
  publicBaseUrl,
} from "./config.js";

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c,
  );
}

export function siteHeader(env?: NodeJS.ProcessEnv, { sample = false, alertsPage = false } = {}) {
  const link = alertsPage
    ? '<a class="my-alerts" href="/">Find a daycare</a>'
    : accountsConfigured(env)
      ? `<a class="my-alerts" href="/alerts">${icon("bell")}My alerts</a>`
      : '<a class="my-alerts" href="/about">How we grade</a>';
  return `<header class="main-head">
    <nav class="wrap" aria-label="Main">
      <a class="home" href="/" aria-label="${SITE_NAME} home">${wordmark}</a>
      ${sample ? '<a class="sample" href="/demo">Sample record<span class="sr">. Demo controls. No emails are sent.</span></a>' : ""}
      ${link}
    </nav>
  </header>`;
}

export function siteFooter({ sample = false, checked = "", record = false } = {}) {
  return `<footer class="wrap footer">
    <div>
      <p>${sample ? "Texas HHSC record format · Sample data" : "Source: Texas HHSC" + (checked ? " checked " + escapeHtml(checked) : "")}</p>
      <a class="link" href="${record ? "#score" : "/about"}">How we grade</a>
    </div>
    <p>${sample ? "Fictional record and sample data. " : ""}${SITE_NAME} grades are independent of Texas HHSC and cannot predict safety.</p>
    <nav aria-label="Sources and help">
      ${sample ? '<a href="#state-record">All state records</a>' : `<a href="${HHSC_SEARCH}">Check license status</a>`}
      <a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a>
    </nav>
  </footer>`;
}

export function layout(opts: {
  title?: string;
  description?: string;
  jsonLd?: unknown;
  body: string;
  env?: NodeJS.ProcessEnv;
  alertsPage?: boolean;
  daycarePage?: boolean;
  parentTools?: boolean;
  noIndex?: boolean;
  canonicalPath?: string;
  googleSiteVerification?: string;
}): string {
  const desc =
    opts.description || "Search Texas daycare licenses, inspections and violations from Texas HHSC.";
  const jsonLd = opts.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";
  const canonical = opts.canonicalPath
    ? `<link rel="canonical" href="${escapeHtml(publicBaseUrl(opts.env) + opts.canonicalPath)}" />`
    : "";
  const token = opts.googleSiteVerification?.trim();
  const verification = token && /^[A-Za-z0-9_-]+$/.test(token)
    ? `\n  <meta name="google-site-verification" content="${token}" />`
    : "";
  const accountScripts = opts.alertsPage && opts.env && hostedAccounts(opts.env)
    ? `<script defer crossorigin="anonymous" data-clerk-publishable-key="${escapeHtml(opts.env.CLERK_PUBLISHABLE_KEY)}"
       src="${clerkFrontend(opts.env)}/npm/@clerk/clerk-js@6/dist/clerk.browser.js"></script>
       <script defer src="/alerts/client.js"></script>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title ? `${opts.title} · ${SITE_NAME}` : SITE_NAME)}</title>
  <meta name="application-name" content="${SITE_NAME}" />${verification}
  <meta property="og:site_name" content="${SITE_NAME}" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <meta name="description" content="${escapeHtml(desc)}" />${opts.noIndex ? '\n  <meta name="robots" content="noindex,follow" />' : ""}
  ${opts.parentTools ? '<script type="module" src="/parent-client.js"></script>' : ""}
  <link rel="preload" href="/fonts/allo-variable.woff2" as="font" type="font/woff2" crossorigin />
  ${opts.daycarePage
    ? `<link rel="stylesheet" href="/daycare.css" />
  <script type="module" src="/daycare-client.js"></script>`
    : '<link rel="stylesheet" href="/styles.css" />'}
  ${canonical}
  ${jsonLd}
  ${accountScripts}
</head>
<body>
  <a href="#content" class="skip">Skip to content</a>
  ${opts.daycarePage ? opts.body : `
  ${siteHeader(opts.env, { alertsPage: opts.alertsPage })}
  <div id="content" tabindex="-1">${opts.body}</div>
  ${siteFooter()}`}
</body>
</html>`;
}

export function robotsTxt(env?: NodeJS.ProcessEnv): string {
  const base = publicBaseUrl(env);
  return `User-agent: *
Allow: /
Disallow: /mcp
Disallow: /alerts
Disallow: /unsubscribe
Sitemap: ${base}/sitemap.xml
`;
}

export function llmsTxt(env?: NodeJS.ProcessEnv): string {
  const base = publicBaseUrl(env);
  return `# ${SITE_NAME}

Texas-only lookup of HHSC Child Care Regulation records: licenses, inspections, and deficiencies.

Coverage: Licensed Center, Licensed Child-Care Home, Registered Child-Care Home, Listed Family Home.

Data: Texas Open Data Portal (CC0) — operations bc5r-88dy, activities m5q4-3y3d, non-compliance tqgd-mf4x on data.texas.gov.
Check the official file for current status. Record counts vary by provider type.

Facility pages: ${base}/tx/{operation_number}
Search: ${base}/
Sitemap: ${base}/sitemap.xml
MCP (Streamable HTTP, read-only): ${base}/mcp
Tools: search_facilities, get_facility_record, list_recent_violations
Official parent search: https://childcare.hhs.texas.gov/Public/childcaresearch/
`;
}

export function alertsComingSoon(): string {
  return `<p class="alerts-soon">Email alerts coming soon.</p>`;
}

export function subscribeForm(
  operationNumber: string,
  env?: NodeJS.ProcessEnv,
  opts?: { removed?: boolean },
): string {
  if (opts?.removed) {
    return `<p class="muted">Alerts are unavailable because this facility is no longer in Texas records.</p>`;
  }
  if (!accountsConfigured(env)) return alertsComingSoon();
  const channel = smsConfigured(env ?? process.env) ? "email or text" : "email";
  return `<a class="clerk-login action" href="/alerts?q=${encodeURIComponent(operationNumber)}">${icon("bell")}Get free violation alerts<span class="sr"> by ${channel}</span></a>`;
}
