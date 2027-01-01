import { escapeHtml as esc } from "./html.js";
import { icon } from "./daycareIcons.js";
import type { InspectionRow, ViolationRow } from "./queries.js";

// Texas publishes calendar dates. Preserve their printed day even in a different time zone.
const full = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const short = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
function day(value: string | null | undefined) {
  return value ? Date.parse(value.slice(0, 10)) : NaN;
}
export function stateDate(value: string | null | undefined) {
  const time = day(value);
  return Number.isFinite(time) ? short.format(time) : "not listed";
}
export function dateOrderNote(row: ViolationRow, activity: string | null | undefined) {
  const checked = day(activity);
  const corrected = day(row.corrected_date);
  const verified = day(row.date_correction_verified);
  if (corrected < checked || verified < checked) {
    return "The state lists a correction or verification before the activity date.";
  }
  if (verified < corrected) return "The state lists verification before the correction date.";
  return "";
}

const count = (n: number, noun: string, plural = noun + "s") => `${n} ${n === 1 ? noun : plural}`;
const riskLevel = (v: ViolationRow) => (v.standard_risk_level || "").toLowerCase().trim().replace(/-/g, " ");
const risk = (v: ViolationRow) => {
  const level = riskLevel(v);
  return level ? esc(level.charAt(0).toUpperCase() + level.slice(1)) + " risk" : "Risk not listed";
};
function finding(v: ViolationRow, visitDate: string, multiple: boolean) {
  const conflict = dateOrderNote(v, visitDate);
  const standard = v.standard_number_description?.trim().replace(/^\d+\.\d+[^ ]*\s+-\s+/, "");
  const text = v.narrative?.trim() || standard || "Violation details not listed.";
  const corrected = stateDate(v.corrected_date);
  const verified = stateDate(v.date_correction_verified);
  const dates =
    corrected === "not listed" && verified === "not listed"
      ? '<p class="missing">Texas lists no correction or verification date.</p>'
      : `<dl class="resolution">
         <div><dt>Corrected</dt><dd>${corrected === "not listed" ? "Not listed" : corrected}</dd></div>
         <div><dt>Verified by Texas</dt><dd>${verified === "not listed" ? "Not listed" : verified}</dd></div>
       </dl>`;
  return `<article class="finding">
    ${multiple ? `<p class="subrisk${riskLevel(v) === "high" ? " critical" : ""}">${risk(v)}</p>` : ""}
    <h3${text.length > 160 ? ' class="long-copy"' : ""}>${esc(text)}</h3>
    ${dates}
    ${conflict ? `<p class="critical conflict">${conflict}</p>` : ""}
  </article>`;
}

function visit(a: InspectionRow, findings: ViolationRow[]) {
  const date = a.activity_date!;
  const time = day(date);
  const kind = a.activity_type?.toLowerCase().trim() || "activity";
  const type = kind[0].toUpperCase() + kind.slice(1);
  const high = findings.some((v) => riskLevel(v) === "high");
  const hasViolation = findings.length > 0 || /^y(es)?$/i.test(a.violation_found || "");
  const clean = !hasViolation && /^no?$/i.test(a.violation_found || "");
  const pending = !hasViolation && !clean;
  const status = clean
    ? "No violations"
    : pending
      ? /^pending$/i.test(a.violation_found || "")
        ? "Result pending"
        : "Result not listed"
      : findings.length
        ? count(findings.length, "violation")
        : "Violation reported";
  const note = hasViolation
    ? "Texas reported a violation. Details are missing."
    : clean
      ? "No violations recorded."
      : status + ".";
  const marker = hasViolation
    ? `<span class="spot alert${high ? " high" : ""}" aria-hidden="true"><span>!</span></span>`
    : `<span class="spot ${clean ? "clean" : "pending"}" aria-hidden="true">${clean ? icon("check") : "?"}</span>`;
  const riskLabel = findings.length === 1 ? risk(findings[0]) : findings.length ? status : "";
  const severity = high ? "bad" : pending ? "unknown" : clean ? "good" : "warn";
  const shortDate = short.format(time);
  return {
    inspection: kind === "inspection",
    count: findings.length,
    severe: findings.filter((v) => riskLevel(v) === "high").length,
    missing: hasViolation && !findings.length,
    pending,
    render: (
      open: boolean,
    ) => `<details${open ? " open" : ""} class="visit" data-day="${monthDay.format(time)}" data-year="${new Date(time).getUTCFullYear()}"
              data-label="${monthDay.format(time)} ${new Date(time).getUTCFullYear()}, ${esc(type)}, ${status}${high ? ", high risk" : ""}">
      <summary>${marker}<time datetime="${esc(date.slice(0, 10))}">${shortDate}</time>
        <span>${kind !== "inspection" ? esc(type) + " · " : ""}${status}${high ? " · High risk" : ""}</span>${icon("down")}</summary>
      <div class="report ${severity}">
        <div class="datebar"><span>${kind !== "inspection" ? esc(type) + " · " : ""}${full.format(time)}</span>${riskLabel ? `<span>${riskLabel}</span>` : ""}</div>
        ${findings.length ? findings.map((v) => finding(v, date, findings.length > 1)).join("") : `<h3>${note}</h3>`}
      </div>
    </details>`,
  };
}

// The server list works without JavaScript. The browser reuses the same report
// nodes for its timeline so findings and dates cannot diverge between views.
export function inspectionHistory(
  activities: InspectionRow[],
  violations: ViolationRow[],
  now: number,
  undated: number,
) {
  const grouped = new Map<string, ViolationRow[]>();
  for (const item of violations) {
    if (!item.activity_id) continue;
    const rows = grouped.get(item.activity_id) || [];
    rows.push(item);
    grouped.set(item.activity_id, rows);
  }
  const recent = activities
    .filter((a) => {
      const date = Date.parse(a.activity_date || "");
      return Number.isFinite(day(a.activity_date)) && date <= now && date >= now - 730 * 86400000;
    })
    .sort((a, b) => Date.parse(b.activity_date!) - Date.parse(a.activity_date!))
    .map((a) => visit(a, grouped.get(a.activity_id) || []));
  const n = recent.filter((v) => v.inspection).length;
  const matching = recent.reduce((sum, v) => sum + v.count, 0);
  const severe = recent.reduce((sum, v) => sum + v.severe, 0);
  const incomplete = recent.some((v) => v.missing);
  const pending = recent.filter((v) => v.pending).length;
  const counts = [
    count(n, "inspection"),
    recent.length > n && count(recent.length - n, "other activity", "other activities"),
    matching
      ? count(matching, "violation") + (incomplete ? " with details" : "")
      : incomplete
        ? "violation details missing"
        : pending || undated
          ? ""
          : "no violations",
    severe && `${severe} high risk`,
    pending && count(pending, "unknown result"),
  ]
    .filter(Boolean)
    .join(", ");
  // Open the newest finding, or the latest date if the file is clear.
  const selected = recent.find((v) => v.count || v.missing) || recent[0];
  const toggle = recent.length
    ? `<button type="button" class="layout-switch" aria-controls="history-view" hidden>
        <span data-list>${icon("list")}View list</span><span data-line hidden>${icon("graph")}Timeline</span>
      </button>`
    : "";
  const history = !recent.length
    ? '<p class="no-data">No dated inspections or other activities in the last 24 months.</p>'
    : `<div class="list">${recent.map((v) => v.render(v === selected)).join("")}</div>
      <div class="trace" hidden>
        <div class="page-turn" hidden>
          <button type="button" data-older>${icon("back")}Older</button>
          <span aria-live="polite"></span>
          <button type="button" data-newer>Newer${icon("forward")}</button>
        </div>
        <div class="line" role="tablist" aria-label="Inspection and activity dates"></div>
        <div id="current-visit" role="tabpanel" tabindex="0"></div>
      </div>`;
  return `<div class="section-head">
    <div><h2 id="history-head">Inspection history</h2>
    ${recent.length ? `<p class="visit-count">${counts} <span class="${activities.length > recent.length ? "timeframe" : "sr"}">in the last 24 months</span></p>` : ""}</div>
    ${toggle}
  </div><div id="history-view">${history}</div>`;
}
