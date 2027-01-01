import { icon, wordmark } from "./daycareIcons.js";
import {
  HHSC_SEARCH,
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

export function layout(opts: {
  title: string;
  description?: string;
  jsonLd?: unknown;
  body: string;
  env?: NodeJS.ProcessEnv;
  alertsPage?: boolean;
  inkHeader?: boolean;
  daycarePage?: boolean;
  canonicalPath?: string;
}): string {
  const desc =
    opts.description || "Search Texas daycare licenses, inspections and violations from Texas HHSC.";
  const accountLayout = opts.alertsPage || opts.inkHeader;
  const headerLink = opts.alertsPage
    ? '<a class="rubric-link" href="/">Find a daycare</a>'
    : accountsConfigured(opts.env)
      ? '<a class="rubric-link" href="/alerts">My alerts</a>'
      : '<a class="rubric-link" href="/about">How we grade</a>';
  const jsonLd = opts.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";
  const canonical = opts.canonicalPath
    ? `<link rel="canonical" href="${escapeHtml(publicBaseUrl(opts.env) + opts.canonicalPath)}" />`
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
  <title>${escapeHtml(opts.title)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <meta name="description" content="${escapeHtml(desc)}" />
  ${opts.daycarePage
    ? `<link rel="preload" href="/fonts/allo-variable.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/daycare.css" />
  <script type="module" src="/daycare-client.js"></script>`
    : '<link rel="stylesheet" href="/styles.css" />'}
  ${canonical}
  ${jsonLd}
  ${accountScripts}
</head>
<body>
  <a href="#content" class="skip">Skip to content</a>
  ${opts.daycarePage ? opts.body : `
  <header class="chrome">
    <div class="wrap chrome-inner">
      <a class="logo" href="/" aria-label="HowSafe home">
        ${accountLayout ? wordmark : `<svg width="33" height="35" viewBox="0 0 34 36" fill="none" aria-hidden="true">
          <path d="M2 12 17 1l15 11v8q0 9-15 15Q2 29 2 20Z" fill="currentColor"/>
          <path d="M10 18l5 5 10-11" stroke="white" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>HowSafe`}</a>
      ${headerLink}
    </div>
  </header>
  <div id="content" tabindex="-1">${opts.body}</div>
  <footer>
    <div class="wrap site-footer">
      <span>Source: Texas HHSC</span>
      <a href="${HHSC_SEARCH}">Check current license status</a>
      <a href="/about">How we grade</a>
      <nav aria-label="Help and policies">
        <a href="/support">Support</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
      </nav>
    </div>
  </footer>`}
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
  return `# How Safe Is My Daycare?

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
