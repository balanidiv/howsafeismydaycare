import { hhscRecordUrl, publicBaseUrl } from "./config.js";
import {
  gradeFacility,
  isScarDriver,
  isUncorrected,
  parentRiskWord,
} from "./grade.js";
import { escapeHtml, layout, subscribeForm } from "./html.js";
import { noticeText } from "./notices.js";
import {
  lastInspection,
  type FacilityRow,
  type InspectionRow,
  type ViolationRow,
} from "./queries.js";

function fmtDate(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function zipOf(op: FacilityRow): string {
  return String(op.zipcode || "").replace(/\s+/g, " ").trim().slice(0, 5);
}

function commaList(value: string | null | undefined, empty = "—"): string {
  const parts = String(value ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts.join(", ") : empty;
}

function displayAddress(address: string | null | undefined, zip: string): string {
  const addr = String(address || "").replace(/\s+/g, " ").trim();
  if (!zip) return addr;
  if (addr.includes(zip)) return addr;
  return addr ? `${addr} · ${zip}` : zip;
}

function signed(n: number): string {
  if (n > 0) return "+" + n;
  if (n < 0) return "\u2212" + Math.abs(n);
  return "0";
}

function riskClass(level: string | null): string {
  const l = String(level || "");
  if (l === "High") return "risk High";
  if (l.indexOf("Medium High") !== -1) return "risk mh";
  return "risk";
}

export function renderHome(opts: {
  q: string;
  rows: Array<{
    facility: FacilityRow;
    inspections: InspectionRow[];
    violations: ViolationRow[];
  }>;
  error?: string;
  env?: NodeJS.ProcessEnv;
}): string {
  const status = opts.q
    ? `${opts.rows.length} matches · not a state rating`
    : "Austin default · last 24 months · not a state rating";
  const cards = opts.rows
    .map(({ facility, inspections, violations }) => {
      const { grade, driver } = gradeFacility(facility, inspections, violations);
      const scar = isScarDriver(driver) ? " is-scar" : "";
      const high = grade.uncorrectedHigh ? '<div class="high-word">SEVERE</div>' : "";
      const zip = zipOf(facility);
      const loc = [facility.city, "TX", zip].filter(Boolean).join(" ");
      return `<article class="card">
        <div class="grade-tile ${escapeHtml(grade.cls)}" title="${escapeHtml(grade.label)}">${escapeHtml(grade.letter)}</div>
        <div class="card-main">
          <h2>${escapeHtml(facility.operation_name || "Unnamed facility")}</h2>
          <div class="file-kicker">${escapeHtml(facility.operation_type || "Licensed operation")} · #${escapeHtml(facility.operation_number)} · ${escapeHtml(loc)}</div>
          ${high}
        </div>
        <p class="grade-driver${scar}">${escapeHtml(driver)}</p>
        <a class="learn" href="/tx/${encodeURIComponent(facility.operation_number)}">Learn more →</a>
      </article>`;
    })
    .join("");
  const err = opts.error ? `<div class="err">${escapeHtml(opts.error)}</div>` : "";
  const body = `
  <div class="wrap page-head">
    <section class="search-block">
      <form class="search" method="get" action="/">
        <label for="q">Search by name, city, or ZIP</label>
        <div class="search-pill">
          <input id="q" name="q" type="search" value="${escapeHtml(opts.q)}" placeholder="Search by name, city, or ZIP" />
          <button type="submit">Search</button>
        </div>
      </form>
      <p class="hints">
        <a href="/?q=Montessori">Montessori</a>
        <a href="/?q=Austin">Austin</a>
        <a href="/?q=78704">78704</a>
      </p>
    </section>
    <div class="status">${escapeHtml(status)}</div>
    ${err}
  </div>
  <div class="wrap">
    <div class="list-pane" style="padding-bottom:64px">${cards || '<p class="muted">No licensed operations matched.</p>'}</div>
  </div>`;
  return layout({
    title: "How Safe Is My Daycare?",
    body,
    env: opts.env,
    canonicalPath: "/",
  });
}

export function renderFacilityPage(opts: {
  facility: FacilityRow;
  inspections: InspectionRow[];
  violations: ViolationRow[];
  notice?: string;
  env?: NodeJS.ProcessEnv;
}): string {
  const { facility, inspections, violations } = opts;
  const { grade, driver } = gradeFacility(facility, inspections, violations);
  const scar = isScarDriver(driver) ? " is-scar" : "";
  const removed = Boolean(facility.removed_from_source);
  const tileCls = removed ? "g-closed" : grade.cls;
  const zip = zipOf(facility);
  const hhsc = hhscRecordUrl(facility.operation_id);
  const last = lastInspection(inspections);
  const high = grade.uncorrectedHigh ? '<div class="high-word">SEVERE</div>' : "";
  const cap = grade.capped
    ? '<p class="mix-cap">This file is capped at 79. Uncorrected severe in the last 24 months cannot be erased.</p>'
    : "";

  const inspectHtml = inspections.length
    ? inspections
        .map((a) => {
          return `<div class="sheet"><strong>${escapeHtml(fmtDate(a.activity_date))} · ${escapeHtml(a.activity_type || "Activity")}</strong>
            <span class="muted">Violation found: ${escapeHtml(a.violation_found || "—")}</span></div>`;
        })
        .join("")
    : '<p class="muted">No inspection rows in the public file for this operation.</p>';

  const defHtml = violations.length
    ? violations
        .map((d) => {
          const openHigh = String(d.standard_risk_level) === "High" && isUncorrected(d.raw);
          const rowClass =
            "finding" + (openHigh ? " is-open-high" : "") + (!isUncorrected(d.raw) ? " is-corrected" : "");
          return `<div class="${rowClass}"><div class="finding-head"><strong>${escapeHtml(d.standard_number_description || "Standard")}</strong>
            <span class="${riskClass(d.standard_risk_level)}">${escapeHtml(String(parentRiskWord(d.standard_risk_level) || "n/a").toUpperCase())}</span></div>
            ${d.narrative ? `<p>${escapeHtml(d.narrative)}</p>` : ""}
            <div class="muted">Corrected at inspection: ${escapeHtml(d.corrected_at_inspection || "—")} · Corrected ${escapeHtml(fmtDate(d.corrected_date))} · Verified ${escapeHtml(fmtDate(d.date_correction_verified))}</div></div>`;
        })
        .join("")
    : '<p class="muted">No published non-compliance rows. That can still mean a thin file — read the inspections below.</p>';

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ChildCare",
    name: facility.operation_name,
    url: `${publicBaseUrl(opts.env)}/tx/${encodeURIComponent(facility.operation_number)}`,
    sameAs: hhsc,
    address: {
      "@type": "PostalAddress",
      streetAddress: facility.address_line || facility.location_address,
      addressLocality: facility.city,
      addressRegion: "TX",
      postalCode: zip,
      addressCountry: "US",
    },
  };

  const noticeMsg = noticeText(opts.notice);
  const notice = noticeMsg ? `<div class="status">${escapeHtml(noticeMsg)}</div>` : "";
  const removedBanner = removed
    ? `<div class="removed-banner" role="status">No longer in Texas records as of ${escapeHtml(fmtDate(facility.last_seen))}. Last known record below.</div>`
    : "";
  const alertsHtml = subscribeForm(facility.operation_number, opts.env, { removed });
  const body = `
  <div class="wrap">
    <div class="page">
      <p class="crumb"><a href="/">Search</a> / ${escapeHtml(facility.city || "Texas")}</p>
      ${removedBanner}
      <div class="folder-head"><div class="title-row">
        <div class="grade-tile grade-lg ${escapeHtml(tileCls)}" title="${escapeHtml(removed ? "No longer in Texas records" : grade.label)}">${escapeHtml(grade.letter)}</div>
        <p class="grade-driver${scar}">${escapeHtml(driver)}</p>
        <div>
          <div class="kicker">${escapeHtml(facility.operation_type || "")} · #${escapeHtml(facility.operation_number)} · ${escapeHtml(facility.city || "Texas")} TX${zip ? " " + zip : ""}</div>
          <h1>${escapeHtml(facility.operation_name || "Facility")}</h1>
          ${high}
          <p class="muted">${escapeHtml(displayAddress(facility.location_address, zip))}</p>
        </div>
      </div></div>
      <a class="official-bar" href="${escapeHtml(hhsc)}" target="_blank" rel="noopener">Open the official HHSC file</a>
      <p class="muted">This letter grade is ours, not the state's. Texas HHSC does not assign A–F ratings.</p>
      <div class="mix-quiet">
        <div><b>${escapeHtml(signed(grade.safety))}</b><span>Safety</span></div>
        <div><b>${escapeHtml(signed(grade.inspect))}</b><span>Inspections</span></div>
        <div><b>${escapeHtml(facility.operation_status === "Y" ? "Open" : "Inactive")}</b><span>License</span></div>
      </div>
      ${cap}
      <div class="facts">
        <p>Last inspection ${escapeHtml(fmtDate(last?.activity_date || null))} · Capacity ${escapeHtml(facility.total_capacity || "—")} · Ages ${escapeHtml(commaList(facility.licensed_to_serve_ages))}</p>
        <p>Hours ${escapeHtml(facility.hours_of_operation || "—")} · ${escapeHtml(commaList(facility.days_of_operation, ""))} · Adverse action: ${escapeHtml(facility.adverse_action || "—")} · Corrective action: ${escapeHtml(facility.corrective_action || "—")}</p>
      </div>
      ${notice}
      <div class="section"><h2>Email alerts</h2>${alertsHtml}</div>
      <div class="section"><h2>Findings</h2>${defHtml}</div>
      <div class="section"><h2>Inspections</h2>${inspectHtml}</div>
    </div>
  </div>`;
  return layout({
    title: `${facility.operation_name || "Facility"} · How Safe Is My Daycare?`,
    jsonLd,
    body,
    env: opts.env,
    canonicalPath: `/tx/${encodeURIComponent(facility.operation_number)}`,
  });
}

export function renderAbout(): string {
  const body = `
  <div class="wrap">
    <article class="page prose">
      <div class="kicker">Methodology</div>
      <h1>Public records, one search box.</h1>
      <p>Every facility page links to that operation’s official record on <a href="https://childcare.hhs.texas.gov/Public/childcaresearch/" target="_blank" rel="noopener">Search Texas Child Care</a>. This server stores a nightly snapshot of the same HHSC Child Care Licensing tables and adds a derived grade so you can scan a file quickly.</p>
      <h2>Where the data comes from</h2>
      <ul>
        <li><a href="https://data.texas.gov/d/bc5r-88dy">Operations</a></li>
        <li><a href="https://data.texas.gov/d/m5q4-3y3d">Inspections / investigations / assessments</a></li>
        <li><a href="https://data.texas.gov/d/tqgd-mf4x">Non-compliance (deficiencies)</a></li>
      </ul>
      <p>The letter grade is ours, not the state's. Parent-facing words: High → severe, Medium-High/Medium → moderate, Low → minor. F only for an open High (both correction dates missing).</p>
      <p>No ads. No tracking scripts. MCP tools at <code>/mcp</code> are read-only.</p>
    </article>
  </div>`;
  return layout({ title: "How this works · How Safe Is My Daycare?", body, canonicalPath: "/about" });
}

export function renderSimple(title: string, message: string): string {
  const body = `<div class="wrap"><div class="page"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/">Back to search</a></p></div></div>`;
  return layout({ title: `${title} · How Safe Is My Daycare?`, body });
}

export function renderConfirmPage(opts: { token: string; valid: boolean; operationNumber?: string }): string {
  if (!opts.valid) {
    return renderSimple("Could not confirm", "That confirmation link is invalid or expired.");
  }
  const body = `<div class="wrap"><div class="page">
    <h1>Confirm email alerts</h1>
    <p>Click the button below to finish subscribing${opts.operationNumber ? ` to operation #${escapeHtml(opts.operationNumber)}` : ""}.</p>
    <form method="post" action="/confirm">
      <input type="hidden" name="token" value="${escapeHtml(opts.token)}" />
      <button type="submit">Confirm subscription</button>
    </form>
    <p class="muted">Grade is ours, not the state's.</p>
    <p><a href="/">Back to search</a></p>
  </div></div>`;
  return layout({ title: "Confirm subscription · How Safe Is My Daycare?", body });
}
