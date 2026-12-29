import { alertsConfigured, publicBaseUrl } from "./config.js";

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c
  );
}

export function layout(opts: {
  title: string;
  description?: string;
  jsonLd?: unknown;
  body: string;
  env?: NodeJS.ProcessEnv;
  canonicalPath?: string;
}): string {
  const desc = opts.description || "Texas HHSC daycare licenses, inspections, and findings in parent words.";
  const jsonLd = opts.jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(opts.jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";
  const path = opts.canonicalPath || "/";
  const canonical = `${publicBaseUrl(opts.env)}${path.startsWith("/") ? path : `/${path}`}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(desc)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;650;700&family=DM+Sans:ital,wght@0,400;0,500;0,600;1,400&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/styles.css" />
  ${jsonLd}
</head>
<body>
  <header class="chrome">
    <div class="wrap chrome-inner">
      <a class="logo" href="/">How Safe Is My Daycare?</a>
      <a class="chrome-link" href="https://divy.am/" rel="noopener">Div Balani</a>
    </div>
  </header>
  ${opts.body}
  <footer>
    <div class="wrap">
      <div>Source: Texas HHSC Child Care Licensing open data. Not an official state grade.</div>
      <div><a href="/about">Methodology</a></div>
    </div>
  </footer>
</body>
</html>`;
}

export function robotsTxt(env?: NodeJS.ProcessEnv): string {
  const base = publicBaseUrl(env);
  return `User-agent: *
Allow: /
Disallow: /mcp
Disallow: /confirm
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
Grades are computed by this project from those records. They are not assigned by the State of Texas.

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
  opts?: { removed?: boolean }
): string {
  if (opts?.removed) {
    return `<p class="muted">Alerts are unavailable because this facility is no longer in Texas records.</p>`;
  }
  if (!alertsConfigured(env)) return alertsComingSoon();
  return `<form class="search" method="post" action="/tx/${escapeHtml(operationNumber)}/subscribe">
    <label for="email">Email alerts for this file</label>
    <div class="search-pill">
      <input id="email" name="email" type="email" required placeholder="you@example.com" autocomplete="email" />
      <button type="submit">Subscribe</button>
    </div>
  </form>
  <p class="muted">Double opt-in. One digest on nights with new findings. Unsubscribe in one click.</p>`;
}
