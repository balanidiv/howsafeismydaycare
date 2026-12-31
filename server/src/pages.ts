import { dateOrderNote, inspectionHistory, stateDate } from "./daycareHistory.js";
import { icon, stamp, wordmark } from "./daycareIcons.js";
import { daycareDetails, displayCity, googleReviews, recordAddress, sampleReviewComparison } from "./daycareProfile.js";
import { matchedAggregate, type GoogleListing } from "./googleReviewScore.js";
import { schoolhouse } from "./landscape.js";
import { rubric } from "./rubric.js";
import { accountsConfigured, HHSC_SEARCH, hhscRecordUrl, publicBaseUrl } from "./config.js";
import { gradeFacility, isUncorrected, parentRiskWord } from "./grade.js";
import { escapeHtml, layout, subscribeForm } from "./html.js";
import {
  lastInspection,
  licenseStatus,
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
  return String(op.zipcode || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 5);
}

function commaList(value: string | null | undefined, empty = "—"): string {
  const parts = String(value ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts.join(", ") : empty;
}

function displayAddress(address: string | null | undefined, zip: string): string {
  const addr = String(address || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!zip) return addr;
  if (addr.includes(zip)) return addr;
  return addr ? `${addr}${/\bTX$/i.test(addr) ? " " : ", "}${zip}` : zip;
}

function riskClass(level: string | null): string {
  const l = String(level || "");
  if (l === "High") return "risk High";
  if (l.indexOf("Medium High") !== -1) return "risk mh";
  return "risk";
}

function gradeSummary(driver: string, last: InspectionRow | null) {
  const date = last
    ? `<span class="inspection-date">Last inspection ${stateDate(last.activity_date)}</span>`
    : "";
  return `<p class="grade-driver${last ? "" : " limited-record"}">${escapeHtml(driver)}${date}</p>`;
}

function history(items: string[], label: string) {
  const rest = items.length - 3;
  return (
    items.slice(0, 3).join("") +
    (rest > 0
      ? `<details><summary>Show ${rest} more ${label}</summary>${items.slice(3).join("")}</details>`
      : "")
  );
}

function searchSuffix(q: string, page: number): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (page > 1) params.set("page", String(page));
  return params.size ? "?" + escapeHtml(params.toString()) : "";
}

export function renderHome(opts: {
  q: string;
  page?: number;
  offset?: number;
  hasNext?: boolean;
  rows: Array<{
    facility: FacilityRow;
    googleListing?: GoogleListing;
    gradeOnOpen?: boolean;
    inspections: InspectionRow[];
    violations: ViolationRow[];
  }>;
  error?: string;
  env?: NodeJS.ProcessEnv;
}): string {
  const { q, page = 1, offset = 0, hasNext = false } = opts;
  const home = !q && page === 1;
  const count = opts.rows.length;
  const range = count === 1 ? `Result ${offset + 1}` : `Showing ${offset + 1}–${offset + count}`;
  const status = hasNext || page > 1 ? range : `${count} ${count === 1 ? "match" : "matches"}`;
  const pagination =
    hasNext || page > 1
      ? `
    <nav class="search-pages" aria-label="Search results pages">
      ${page > 1 ? `<a rel="prev" href="/${searchSuffix(q, page - 1)}">← Previous</a>` : ""}
      <span>Page ${page}</span>
      ${hasNext ? `<a rel="next" href="/${searchSuffix(q, page + 1)}">Next →</a>` : ""}
    </nav>`
      : "";
  const empty =
    page > 1
      ? `<h2>No more results</h2><a href="/${searchSuffix(q, 1)}">Back to the first page</a>`
      : `<h2>${q ? `No Texas matches for “${escapeHtml(q)}”` : "No Austin records to show"}</h2>
       <p>We cover Texas only. Try a daycare name, city, ZIP code or operation number.</p>
       <a href="${HHSC_SEARCH}">Search the official Texas directory ↗</a>`;
  const cards = opts.rows
    .map(({ facility, inspections, violations, googleListing, gradeOnOpen }) => {
      const { grade, driver } = gradeFacility(facility, inspections, violations, Date.now(), googleListing);
      const high = grade.uncorrectedHigh
        ? '<div class="high-word">High-risk violation with no recorded correction date</div>'
        : "";
      const name = facility.operation_name || `Daycare #${facility.operation_number}`;
      const stateZip = `TX ${zipOf(facility)}`.trim();
      const loc = [facility.city, stateZip].filter(Boolean).join(", ");
      const license = licenseStatus(facility);
      const placeholder = grade.raw === null;
      const caption = placeholder ? "Placeholder" : grade.provisional ? "Provisional" : "Grade";
      const last = lastInspection(inspections.map((row) => ({ ...row, ...row.raw })));
      const action = gradeOnOpen ? "View grade and record" : "View record";
      return `<article class="card${gradeOnOpen ? " grade-on-open" : ""}">
        <div class="card-main">
          <h2>${escapeHtml(name)}</h2>
          <div class="file-kicker">
            <span>${escapeHtml(loc)}</span>
            ${facility.operation_type ? `<span>${escapeHtml(facility.operation_type)}</span>` : ""}
            <span>Operation #${escapeHtml(facility.operation_number)}</span>
            <strong class="${license === "Open" ? "operating" : "check-status"}">${escapeHtml(license)}</strong>
          </div>
          ${high}
        </div>
        ${gradeOnOpen ? "" : `<div class="directory-grade" role="img" aria-label="${placeholder ? "C is a placeholder" : escapeHtml(grade.label + " " + grade.letter)}">
          <span class="grade-tile ${grade.cls}${placeholder ? " no-evidence" : ""}">${grade.letter}</span>
          ${caption}
        </div>`}
        ${gradeSummary((placeholder && !gradeOnOpen ? "No scorable evidence. " : "") + driver, last)}
        <a class="learn" href="/tx/${encodeURIComponent(facility.operation_number)}${searchSuffix(q, page)}" aria-label="${action} for ${escapeHtml(name)}, ${escapeHtml(loc)}, number ${escapeHtml(facility.operation_number)}">${action}</a>
      </article>`;
    })
    .join("");
  const err = opts.error ? `<div class="err" role="alert">${escapeHtml(opts.error)}</div>` : "";
  const body = `
  <main class="wrap directory">
    <section class="search-block">
      ${home ? "" : schoolhouse}
      <h1>${home ? "Find a daycare" : "Find a Texas daycare"}</h1>
      ${home ? `<section class="coverage" aria-label="U.S. daycare map" hidden>
        <div class="map-bar">
          <strong>Available in Texas</strong>
          <button type="button" class="map-jump">Explore Texas →</button>
        </div>
        <div class="map-view" tabindex="0" role="group" aria-label="Daycare map. Scroll, pinch, double-tap or use plus and minus to zoom. Drag or use arrows to pan. Escape resets the map."></div>
        <div class="map-tools">
          <button type="button" aria-label="Zoom in">+</button>
          <button type="button" aria-label="Zoom out">−</button>
          <button type="button" aria-label="Show United States">↺</button>
        </div>
        <div class="map-panel" hidden></div>
        <div class="map-caption" role="status"></div>
      </section><script defer src="/directory-map.js"></script>` : ""}

      <form class="search" role="search" method="get" action="/">
        <label for="q">Daycare name, city, ZIP code or operation number</label>
        <div class="search-pill">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
          <input id="q" name="q" type="search" enterkeyhint="search" value="${escapeHtml(q)}" />
          <button type="submit">Search</button>
        </div>
      </form>
    </section>
    ${
      err ||
      (count
        ? `
      <div class="result-meta">
        <strong>${q ? "" : "Austin, "}${escapeHtml(!q && hasNext ? status.toLowerCase() : status)}</strong>
        <a href="/about">How we grade</a>
      </div>
      <p class="grade-note">HowSafe grades are independent of Texas HHSC. Provisional grades use limited data.</p>
      <div class="list-pane">${cards}</div>${pagination}`
        : `<section class="empty-search">${empty}</section>`)
    }
  </main>`;
  return layout({
    title: "How Safe Is My Daycare?",
    body,
    env: opts.env,
    canonicalPath: "/",
  });
}

export function renderFacilityPage(opts: {
  sample?: boolean;
  googleListing?: GoogleListing;
  q?: string;
  page?: number;
  facility: FacilityRow;
  inspections: InspectionRow[];
  violations: ViolationRow[];
  env?: NodeJS.ProcessEnv;
}): string {
  const { facility } = opts;
  // Show the same source fields gradeFacility uses when a stored row has raw data.
  const inspections = opts.inspections.map((row) => ({ ...row, ...row.raw }));
  const violations = opts.violations.map((row) => ({ ...row, ...row.raw }));
  const now = Date.now();
  const dates = new Map(inspections.map((i) => [i.activity_id, i.activity_date]));
  const activityTime = (row: ViolationRow) =>
    row.activity_id ? Date.parse(dates.get(row.activity_id) || "") : NaN;
  const hasValidDate = (row: ViolationRow) => activityTime(row) <= now;
  const linked = new Set(violations.filter(hasValidDate).map((d) => d.activity_id));
  const highWithoutDate = violations.filter(
    (d) => String(d.standard_risk_level).trim().toUpperCase() === "HIGH" && !hasValidDate(d),
  ).length;
  const listing = matchedAggregate(facility, opts.googleListing);
  const { grade, driver, scoringReviews } = gradeFacility(facility, opts.inspections, opts.violations, now, listing);
  const removed = Boolean(facility.removed_from_source);
  const tileCls = removed ? "g-closed" : grade.cls;
  const zip = zipOf(facility);
  const hhsc = hhscRecordUrl(facility.operation_id);
  const sample = opts.sample === true;
  const comparison = sample && scoringReviews?.points != null ? sampleReviewComparison(opts, grade, now) : "";
  const officialUrl = sample ? 'href="#state-record"' : `href="${escapeHtml(hhsc)}" target="_blank" rel="noopener"`;
  const last = lastInspection(inspections);
  const flag = (value: string | null) => {
    if (/^y(es)?$/i.test(value || "")) return "Yes";
    if (/^no?$/i.test(value || "")) return "No";
    return escapeHtml(value || "Not listed");
  };
  const missingFinding = grade.missingFinding;
  const dateText = stateDate;
  const activityResult = (a: InspectionRow) => {
    const result = flag(a.violation_found);
    if (linked.has(a.activity_id) && result !== "Yes") {
      return "Violation linked to this activity";
    }
    return `Violation found? ${result}`;
  };
  const inspectHtml = inspections.length
    ? history(
        inspections.map(
          (a) => `<div class="activity-row">
            <strong>${escapeHtml(a.activity_type || "Activity")}</strong>
            <span>${dateText(a.activity_date)}${Date.parse(a.activity_date || "") > now ? " (future date)" : ""}</span>
            <span>${activityResult(a)}</span>
          </div>`,
        ),
        inspections.length === 4 ? "activity" : "activities",
      )
    : '<p class="muted">The public file lists no inspection history for this daycare.</p>';

  const defHtml = violations.length
    ? history(
        [...violations]
          .sort((a, b) => (activityTime(b) || 0) - (activityTime(a) || 0))
          .map((d) => {
            const missingDates = isUncorrected(d);
            const dateNote = dateOrderNote(d, dates.get(d.activity_id ?? ""));
            const level = String(d.standard_risk_level || "")
              .trim()
              .toLowerCase()
              .replace(/-/g, " ")
              .replace(/\b\w/g, (letter) => letter.toUpperCase());
            const risk = level ? parentRiskWord(level) : "Unrated";
            return `<article class="record-finding">
              <div class="finding-head">
                <h3>${escapeHtml(d.standard_number_description || "Standard not listed")}</h3>
                <span class="${riskClass(level)}">${escapeHtml(risk.toUpperCase())}</span>
              </div>
              <p class="record-meta"><span>Activity date ${dateText(dates.get(d.activity_id ?? ""))}</span>
                <span>State risk level ${escapeHtml(d.standard_risk_level || "not listed")}</span>
                ${hasValidDate(d) ? "" : "<strong>Excluded from counts due to a missing or future date</strong>"}</p>
              ${d.narrative ? `<p>${escapeHtml(d.narrative)}</p>` : ""}
              <p class="record-meta${missingDates && risk === "severe" ? " missing-correction" : ""}">
                <span>Corrected at inspection? ${flag(d.corrected_at_inspection)}</span>
                <span>Correction date ${dateText(d.corrected_date)}</span>
                <span>Verification date ${dateText(d.date_correction_verified)}</span>
              </p>
              ${dateNote ? `<p class="date-note">${dateNote} <a ${officialUrl}>Check the HHSC file</a>.</p>` : ""}
            </article>`;
          }),
        violations.length === 4 ? "finding" : "findings",
      )
    : missingFinding ? "" : '<p class="muted">The available records list no findings. Check the inspection history below.</p>';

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

  const removedBanner = removed
    ? `<div class="removed-banner" role="status">No longer in Texas records. Last seen ${escapeHtml(fmtDate(facility.last_seen))}. Last known record below.</div>`
    : "";
  const alertsHtml = subscribeForm(facility.operation_number, opts.env, {
    removed,
  });
  const noScore = grade.raw === null;
  const gradeHeading = noScore ? "Provisional grade" : grade.label;
  const points = noScore
    ? "No score"
    : `${grade.letter} · ${grade.score} out of 100`;
  const missing = grade.parts.filter((part) => part.value === null).map(({ name }) =>
    name === rubric.reviews[1] ? name : name.charAt(0).toLowerCase() + name.slice(1),
  );
  const missingList = new Intl.ListFormat("en-US").format(missing);
  const coverage = noScore
    ? "C is a placeholder. There is too little evidence to assess care quality or give a score."
    : !missing.length
      ? "All five sources contributed."
      : `Available sources cover ${grade.coverage}% of the usual weight. This grade excludes ${escapeHtml(missingList)}.`;
  const dateWarning = highWithoutDate
    ? `<p class="missing-correction">${highWithoutDate === 1
        ? "One severe finding has"
        : highWithoutDate + " severe findings have"} no valid activity date. Check the full state record.</p>`
    : "";
  let ceiling = "";
  if (grade.reason && grade.raw !== null) {
    const reason = grade.uncorrectedHigh
      ? "A severe finding has no correction or verification date."
      : driver.endsWith(grade.reason) ? "" : escapeHtml(grade.reason) + ".";
    const adjustment = grade.raw > grade.limit
      ? `This limits the score to ${grade.limit}, down from a weighted score of ${grade.raw}.`
      : `The weighted score of ${grade.raw} is within the ${grade.limit}-point limit.`;
    ceiling = `<p class="score-limit">${reason} ${adjustment}</p>`;
  }
  const scoreRows = grade.parts
    .map(({ name, detail, weight, value }) => {
      const share = value === null ? 0 : (weight * 100) / grade.coverage;
      const score = value === null
        ? '<span aria-hidden="true">—</span><span class="record-sr">Unavailable</span>'
        : Number(value.toFixed(1));
      const context =
        value === null && (name === rubric.count[1] || name === rubric.risk[1])
          ? "Too little evidence"
          : detail.replace(" · ", ", ");
      return `<tr>
        <th scope="row">${escapeHtml(name)}<small>${escapeHtml(context)}</small></th>
        <td>${weight}%</td><td>${Number(share.toFixed(2))}%</td>
        <td${value === null ? ' class="muted"' : ""}>${score}</td>
      </tr>`;
    })
    .join("");
  const name = facility.operation_name || "Facility";
  const city = facility.city?.trim();
  const originalAddress = displayAddress(facility.location_address || facility.address_line, zip);
  const address = recordAddress(originalAddress, city);
  const backLabel = city && opts.q?.trim().toLowerCase() === city.toLowerCase()
    ? escapeHtml(displayCity(city)) + " daycares" : "Back to results";
  const status = licenseStatus(facility);
  const risks = [
    /^y(es)?$/i.test(facility.corrective_action || "") && "Corrective action",
    /^y(es)?$/i.test(facility.adverse_action || "") && "Adverse action",
  ].filter(Boolean);
  const riskNote = risks.length ? `<p class="critical">${risks.join(" and ")} listed. <a ${officialUrl}>Check the Texas record</a></p>` : "";
  const checked = !removed && facility.last_seen ? " checked " + escapeHtml(fmtDate(facility.last_seen)) : "";
  const undated = violations.filter(d => !hasValidDate(d)).length;
  const unmatched = undated
    ? `<p>${undated} ${undated === 1 ? "finding has" : "findings have"} no valid activity date. <a href="#state-record">Review findings</a></p>`
    : "";
  const summary = removed ? "Historical" : noScore ? "Why no score?" : grade.provisional ? "Provisional" : "Grade details";
  const headerLink = accountsConfigured(opts.env) ? `<a class="my-alerts" href="/alerts">${icon("bell")}My alerts</a>`
    : '<a class="my-alerts" href="/about">How we grade</a>';
  const body = `
  <header class="main-head">
    <nav class="wrap" aria-label="Main">
      <a class="home" href="/" aria-label="HowSafe home">${wordmark}</a>
      ${sample ? '<a class="sample" href="/demo">Sample record<span class="sr">. Demo controls, no charges or emails.</span></a>' : ""}
      ${headerLink}
    </nav>
  </header>
  <main id="content" class="wrap provider-record" tabindex="-1">
    ${removedBanner}
    <header class="intro${name.length > 30 ? " longer" : ""}">
      <a class="back-link" href="/${searchSuffix(opts.q || "", opts.page || 1)}">${backLabel}</a>
      <div class="title">
        ${!removed && status !== "Open" ? `<p class="closed critical">${status === "Unknown" ? "Status unknown" : escapeHtml(status)}</p>` : ""}
        <h1>${escapeHtml(name)}</h1>
      </div>
      <div class="contact">
        <p>${escapeHtml(address || "Address not listed")}</p>
        ${googleReviews(facility, sample, listing)}
      </div>
      <a class="grade-link grade-tile ${tileCls}" href="#score">
        <span class="sr">HowSafe grade ${noScore ? "unavailable" : grade.letter + ", " + grade.score + " out of 100"}.</span>
        ${stamp(grade)}
        <span class="provisional">${summary} ${icon("info")}</span>
      </a>
    </header>
    ${riskNote || unmatched || grade.uncorrectedHigh ? `<div class="advisory">
      ${riskNote}
      ${grade.uncorrectedHigh ? '<p class="critical">A high-risk finding has no correction or verification date. <a href="#state-record">Review findings</a></p>' : ""}
      ${unmatched}
    </div>` : ""}
    <div class="columns">
      <section class="history" aria-labelledby="history-head">
        ${inspectionHistory(inspections, violations, now, undated)}
        <div class="sources">
          <a class="link state-link" ${officialUrl}>View Texas records ${icon("out")}</a>
          ${!sample ? '<a class="link archive-link" href="#state-record">Full history</a>' : ""}
        </div>
      </section>
      <div class="subscription">${alertsHtml}</div>
      ${daycareDetails(facility, officialUrl, commaList(facility.licensed_to_serve_ages, "Not listed"), commaList(facility.days_of_operation, ""))}
    </div>
  </main>
  <footer class="wrap footer">
    <div>
      <p>${sample ? "Texas HHSC record format · Sample data" : "Source: Texas HHSC" + checked}</p>
      <a class="link" href="#score">How we grade</a>
    </div>
    <p>${sample ? "Fictional record and sample data. " : ""}HowSafe grades are independent of Texas HHSC and cannot predict safety.</p>
    <nav aria-label="Sources and help">
      ${sample ? '<a href="#state-record">All state records</a>' : ""}
      ${!sample ? `<a href="${HHSC_SEARCH}">Check license status</a>` : ""}
      <a href="/support">Support</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a>
    </nav>
  </footer>
  <div class="wrap supplements">
    <section id="score" tabindex="-1" aria-label="HowSafe grade details">
      <section class="record-score">
        <h2>${escapeHtml(gradeHeading)} <span class="record-points">${points}</span></h2>
        ${gradeSummary(driver, last)}
        ${dateWarning}
        ${ceiling}
        <p>${coverage}</p>
        ${scoringReviews?.points != null ? `<p class="review-weight"><strong>${scoringReviews.userRatingCount.toLocaleString("en-US")} Google reviews</strong> average ${Number(scoringReviews.rating.toFixed(2))} out of 5 overall. That earns ${Number(scoringReviews.points.toFixed(1))} out of 100 for the ${rubric.reviews[0]}% review portion.</p>${comparison}`
          : scoringReviews ? "<p>Google reviews count once this location has at least three ratings.</p>"
          : listing ? "<p>The overall Google Maps rating is shown for reference and does not affect this grade.</p>" : ""}
        <p class="muted">${sample ? "Fictional record and ratings. " : ""}Texas HHSC does not assign these grades.</p>
        <details>
          <summary>See the score breakdown</summary>
          <table>
            <caption>Texas records and Reddit cover 730 days. Google reviews use the overall rating. “Used” excludes missing sources. Scores are out of 100. A dash means unavailable.</caption>
            <thead><tr><th scope="col">Source</th><th scope="col">Usual</th><th scope="col">Used</th><th scope="col">Score</th></tr></thead>
            <tbody>${scoreRows}</tbody>
          </table>
        </details>
        <a href="/about">How we grade daycares</a>
      </section>

    </section>
    <section id="state-record" tabindex="-1" aria-label="All state records">
      ${sample ? '<p>Fictional record. All dates and findings are examples.</p>' : ""}
      ${!sample ? `<a class="official-bar" ${officialUrl}>Open the official HHSC file ${icon("out")}</a>` : ""}
      ${address !== originalAddress ? `<p class="muted">${escapeHtml(originalAddress)}</p>` : ""}
      <section class="record-section">
        <h2>Findings</h2>
        ${missingFinding ? '<p>An activity reports a violation, but its finding details are missing. Check the official file.</p>' : ""}
        ${violations.length ? '<p class="muted">A correction date and state verification are separate. If a date is missing, ask the daycare what changed.</p>' : ""}
        ${defHtml}
      </section>
      <section class="record-section">
        <h2>Inspections</h2>
        <p class="muted">This history also includes reports and assessments. Only inspections with a known result count toward the inspection score.</p>
        ${inspectHtml}
      </section>

    </section>
  </div>
  <dialog aria-label="Daycare record">
    <form method="dialog"><button type="submit" class="close" aria-label="Close">${icon("cross")}</button></form>
    <div class="dialog-body"></div>
  </dialog>`;
  return layout({
    title: `${facility.operation_name || "Facility"} · How Safe Is My Daycare?`,
    jsonLd: sample ? undefined : jsonLd,
    daycarePage: true,
    body,
    canonicalPath: `/tx/${encodeURIComponent(facility.operation_number)}`,
    env: opts.env,
  });
}

export function renderAbout(env: NodeJS.ProcessEnv = process.env): string {
  const body = `
  <div class="wrap">
    <main class="page grade-guide">
      <p class="crumb"><a href="/">Find a Texas daycare</a></p>
      <h1>How daycare grades work</h1>
      <p>We grade the last 730 days of Texas records. Google reviews and public Reddit comments count only when eligible data is available. Texas HHSC does not issue these grades. A grade cannot predict safety or tell you whether a daycare is open.</p>

      <section class="record-section">
        <h2>When evidence is limited</h2>
        <p><strong>Provisional grade</strong> means a source is missing, no inspection could be scored, an activity reports a violation without finding details, or a finding has no valid matching activity date. An inspection that reports a violation counts against the inspection score. Only published, dated findings contribute to the violation count and severity. Even an A can be provisional.</p>
        <p><strong>A provisional C with no score</strong> is a placeholder. We have too little information to assess this daycare.</p>
      </section>

      <section class="record-section">
        <h2>Texas grading formula (v1)</h2>
        <p>Each source can earn up to 100 points. The percentages show the usual weights when all five sources are available.</p>
        <dl class="grade-rules">${Object.values(rubric)
          .map(([weight, name, rule]) => `<div><dt>${escapeHtml(name)} <span>${weight}%</span></dt><dd>${escapeHtml(rule)}</dd></div>`)
          .join("")}</dl>
      </section>

      <section class="record-section">
        <h2>From points to letters</h2>
        <p>Multiply each available score by its weight. Add those results and divide by the total available weight. We exclude missing sources from both steps. We round the result to the nearest whole point, with halves rounded up.</p>
        <p><strong>Example.</strong> Three of four inspections found no violations. The fourth found one Medium violation. Without eligible parent feedback, the scores are 75 for inspections, 95 for count and 92 for severity. The available weights add up to 80%.</p>
        <p class="grade-example">(25 × 75 + 20 × 95 + 35 × 92) ÷ 80 = 87.4375</p>
        <p>That rounds to 87, a provisional B. A starts at 90, B at 80, C at 70 and D at 60. Below 60 is F.</p>
        <h3>What can limit a score?</h3>
        <p>We apply the lowest applicable limit after rounding, before assigning a letter.</p>
        <ul>
          <li><strong>59 (F)</strong> if a High finding in the scoring period has neither a correction date nor a verification date.</li>
          <li><strong>79 (C)</strong> if no inspection could be scored or a finding has a missing, unmatched or future activity date.</li>
          <li><strong>89 (B)</strong> if any High finding falls in the scoring period, even if corrected.</li>
        </ul>
      </section>

      <section class="record-section">
        <h2>Where the data comes from</h2>
        <p>Our daily refresh checks Texas HHSC’s public records for <a href="https://data.texas.gov/d/bc5r-88dy">daycares</a>, <a href="https://data.texas.gov/d/m5q4-3y3d">inspections and investigations</a> and <a href="https://data.texas.gov/d/tqgd-mf4x">violations</a>. Each daycare page links to its official file on <a href="${escapeHtml(HHSC_SEARCH)}" target="_blank" rel="noopener">Search Texas Child Care</a>.</p>
        <h3>Findings and corrections</h3>
        <p>We use the date of the linked activity, including reports and assessments. We exclude findings with missing or future dates from counts. If we have neither a scored inspection nor a dated violation in the period, we omit count and severity.</p>
        <p>We call High findings severe, Medium High and Medium findings moderate, and Medium Low and Low findings minor. Each finding also shows the state’s original risk level.</p>
        <p>The state records correction and verification dates separately. A missing verification date alone does not mean a problem remains open.</p>
        <h3>Google reviews and public Reddit comments</h3>
        <p>Where permitted, we use the overall Google Maps rating for the same daycare and address. It includes ratings with or without written comments and can include older ratings. We need at least three ratings. The score breakdown shows whether they count.</p>
        <p>For example, a 4.7 average earns (4.7 − 1) × 25 = 92.5 out of 100. Google reviews normally count for 15%. With all three Texas scores and no Reddit score, their share is 15 ÷ 95, or 15.79%.</p>
        <p>Public Reddit comments require at least three contributors in the last 730 days. We exclude missing sources from the calculation.</p>
        <p>These opinions are separate from state findings. Check the official file for current details and ask the daycare about corrections.</p>
      </section>
    </main>
  </div>`;
  return layout({ title: "How daycare grades work · How Safe Is My Daycare?", body, env, canonicalPath: "/about" });
}

export function renderSimple(title: string, message: string): string {
  const body = `<div class="wrap"><div class="page"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/">Back to search</a></p></div></div>`;
  return layout({ title: `${title} · How Safe Is My Daycare?`, body });
}
