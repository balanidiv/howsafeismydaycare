import { escapeHtml as esc, layout } from "./html.js";
import { icon, directorySeal, stamp } from "./daycareIcons.js";
import { stateDate } from "./daycareHistory.js";
import { gradeFacility } from "./grade.js";
import type { GoogleListing } from "./googleReviewScore.js";
import { careAges, careDays, displayCity, hoursOfDay, recordAddress } from "./daycareProfile.js";
import { fraction, inspectionTrend } from "./inspectionTrend.js";
import { type FacilityRow, type InspectionRow, type ViolationRow, lastInspection, licenseStatus } from "./queries.js";
import { hhscRecordUrl, SUPPORT_EMAIL } from "./config.js";

type Entry = { facility: FacilityRow; inspections: InspectionRow[]; violations: ViolationRow[]; googleListing?: GoogleListing };
export const compareLimit = 3;
export function comparisonIds(input: unknown) {
  if (typeof input !== "string" || input.length > 100) return [];
  const ids = input.split(",").map(id => id.trim());
  if (ids.length > compareLimit || ids.some(id => !/^\d{1,12}(?:- ?\d{1,12})?$/.test(id))) return [];
  return [...new Set(ids)];
}

export function compareToggle(f: FacilityRow) {
  return `<button type="button" class="compare-toggle" data-compare="${esc(f.operation_number)}" aria-pressed="false" hidden>
    ${icon("compare")}<span>Compare</span><span class="sr"> ${esc(f.operation_name)} #${esc(f.operation_number)}</span>
  </button>`;
}

export function compareBar() {
  return `<aside class="compare-bar" aria-label="Selected daycares" data-limit="${compareLimit}" hidden>
    <div class="wrap">
      <span class="selection-count" role="status"></span>
      <button type="button" class="clear-selection">Clear</button>
      <a class="action" href="/compare">Compare</a>
    </div>
  </aside>`;
}

function comparisonPath(ids: string[]) {
  return ids.length ? "/compare?ids=" + ids.map(encodeURIComponent).join(",") : "/compare";
}

export function shareTools(path: string, f?: FacilityRow) {
  return `<div class="share-tools" data-share-path="${esc(path)}">
    ${f && !f.removed_from_source ? compareToggle(f) : ""}
    <button type="button" data-share hidden>${icon("share")}Share</button>
    <button type="button" data-print hidden>${icon("printer")}Print</button>
    <span role="status" class="sr"></span>
    <input type="text" aria-label="Link to share" readonly hidden>
  </div>`;
}

export const topics = {
  location: "Name or address",
  license: "License or operating status",
  details: "Hours, ages or capacity",
  records: "Inspection or violation history",
  grade: "Grade calculation",
  other: "Something else",
};

export function reportPanel(f: FacilityRow, sample: boolean) {
  const number = encodeURIComponent(f.operation_number);
  const details = `mailto:${SUPPORT_EMAIL}?subject=Texas%20daycare%20%23${number}`;
  return `<details class="issue" id="report">
    <summary>Report incorrect information</summary>
    <form method="post" action="/report/${number}">
      <label>What should we check?
        <select name="topic" required>
          <option value="">Select a detail</option>
          ${Object.entries(topics).map(([v, n]) => `<option value="${v}">${n}</option>`).join("")}
        </select>
      </label>
      <p>${sample ? "This demo sends nothing." : "We’ll check this record against the Texas source. Your report stays private."}</p>
      <button class="action">${sample ? "Try a report" : "Send report"}</button>
    </form>
    <div role="status" tabindex="-1"></div>
    ${sample ? "" : `<a href="${details}">Email details to support</a><p>Leave out children’s names and personal information.</p>`}
  </details>`;
}

function summarize(entry: Entry, now: number) {
  const { facility, inspections, violations } = entry;
  const grade = gradeFacility(facility, inspections, violations, now, entry.googleListing).grade;
  const trend = inspectionTrend(inspections, violations, now);
  const last = lastInspection(inspections);
  const area = [displayCity(facility.city || ""), facility.zipcode?.slice(0, 5)].filter(Boolean).join(" ");
  const address = facility.operation_type === "Licensed Center" && facility.location_address
    ? recordAddress(facility.location_address, facility.city?.trim()) : area;
  return { f: facility, grade, trend, address, last };
}
type Summary = ReturnType<typeof summarize>;
const status = (v: string | null) => /^y(es)?$/i.test(v || "") ? "Yes" : /^no?$/i.test(v || "") ? "No" : "Not listed";

export function renderCompare(entries: Entry[], env: NodeJS.ProcessEnv, missing = false, sample = false) {
  const now = Date.now();
  const rows = entries.map(e => summarize(e, now));
  const ids = rows.map(({ f }) => f.operation_number);
  const row = (name: string, value: (s: Summary) => string | null | undefined) =>
    `<tr><th scope="row">${name}</th>${rows.map(s => `<td>${esc(value(s) || "Not listed")}</td>`).join("")}</tr>`;
  const head = rows.map(({ f, address }) => {
    const other = ids.filter(id => id !== f.operation_number);
    return `<th scope="col">
      <a class="comp-name" href="/tx/${encodeURIComponent(f.operation_number)}">${esc(f.operation_name || "Daycare")} ${icon("forward")}</a>
      <span class="comp-location">${esc(address)}</span>
      <a class="comp-remove" data-remove href="${esc(comparisonPath(other))}" aria-label="Remove ${esc(f.operation_name)}">${icon("cross")}Remove</a>
    </th>`;
  }).join("");
  const badges = rows.map(({ grade }) => `<td>
    <span class="grade-tile ${grade.cls}">${stamp(grade, true)}</span>
    <span class="sr">${grade.score !== null ? `${grade.letter} · ${grade.score} out of 100. ` : ""}</span>
    ${grade.score === null ? "No score" : grade.provisional ? "Provisional" : "Grade"}
  </td>`).join("");
  const table = `<div class="comparison-scroll" role="region" aria-label="Daycare comparison" tabindex="0">
    <table class="comparison-table cols-${ids.length}">
      <caption class="sr">Texas daycares side by side. Inspection history covers 730 days.</caption>
      <thead><tr><th scope="col">Daycare</th>${head}</tr></thead>
      <tbody>
        <tr class="comp-grades"><th scope="row"><a href="/about">Grade ${icon("info")}</a></th>${badges}</tr>
        ${row("Status", s => licenseStatus(s.f))}
        ${row("Care type", s => s.f.operation_type)}
        ${row("Ages", s => careAges(s.f.licensed_to_serve_ages))}
        ${row("Days", s => careDays(s.f.days_of_operation))}
        ${row("Hours", s => hoursOfDay(s.f.hours_of_operation).replace(/ (am|pm)\b/g, "\u00a0$1"))}
        ${row("Capacity", s => s.f.total_capacity)}
        ${row("Last inspection", s => s.last ? stateDate(s.last.activity_date) : "None listed")}
      </tbody><tbody>
        <tr class="comparison-section"><th colspan="${ids.length + 1}" scope="rowgroup">Inspections without violations</th></tr>
        ${row("Latest year", s => fraction(s.trend.latest))}
        ${row("Previous year", s => fraction(s.trend.earlier))}
      </tbody><tbody>
        ${row("Violations · 730 days", s => String(s.trend.earlier.findings + s.trend.latest.findings))}
        ${row("High risk · 730 days", s => String(s.trend.earlier.high + s.trend.latest.high))}
        ${row("Corrective action", s => status(s.f.corrective_action))}
        ${row("Adverse action", s => status(s.f.adverse_action))}
        <tr><th scope="row">Texas record</th>${rows.map(({f}) => `<td><a class="link" href="${sample ? "/tx/" + encodeURIComponent(f.operation_number) : esc(hhscRecordUrl(f.operation_id))}">#${esc(f.operation_number)} ${icon("out")}</a></td>`).join("")}</tr>
      </tbody>
    </table>
  </div>`;
  const body = `<main class="wrap compare-page" data-comparing="${esc(ids.join(","))}">
    <div class="parent-actions"><a class="back-link" data-directory href="/">Back to directory</a>
      ${ids.length ? shareTools(comparisonPath(ids)) : ""}
    </div>
    <h1>Compare daycares</h1>
    ${missing ? `<p role="alert">One or more daycares couldn’t be found. Select them again from the directory.</p>` : ""}
    ${ids.length ? `${directorySeal}${table}
    <p class="comparison-note">Each year covers 365 days. Only inspections with a known result count. Violation totals also include dated reports and assessments.</p>`
    : "<p>Choose Compare on two or three daycares to see their inspection records, ages and schedules side by side.</p>"}
    ${ids.length < compareLimit ? `<a data-directory href="/" class="action">${ids.length ? "Add another daycare" : "Find daycares"} ${icon("forward")}</a>` : ""}
  </main>`;
  return layout({ env, title: "Compare daycares", body, parentTools: true, noIndex: true });
}
