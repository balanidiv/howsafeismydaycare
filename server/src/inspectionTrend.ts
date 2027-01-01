import type { InspectionRow, ViolationRow } from "./queries.js";

const year = 365 * 86400000;
const endOfDay = (time: number) => (Math.floor(time / 86400000) + 1) * 86400000;
const day = (n: number) => new Date(n).toLocaleDateString("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

// Use two equal windows within the same 730 days as the Texas grade. Reports and
// assessments can carry findings, but are never inspections in the denominator.
export function inspectionTrend(activities: InspectionRow[], findings: ViolationRow[], now = Date.now()) {
  const earlier = { total: 0, clean: 0, unknown: 0, findings: 0, high: 0 };
  const latest = { ...earlier };
  const end = endOfDay(now);
  const linked = new Set<string>();
  const periods = new Map<string, typeof latest>();
  for (const row of activities) {
    const date = Date.parse(row.activity_date || "");
    if (date >= end - 2 * year && date <= now)
      periods.set(row.activity_id, date >= end - year ? latest : earlier);
  }
  for (const row of findings) {
    const stats = row.activity_id ? periods.get(row.activity_id) : null;
    if (!stats || !row.activity_id) continue;
    linked.add(row.activity_id);
    stats.findings++;
    if (/^high$/i.test(row.standard_risk_level?.trim() || "")) stats.high++;
  }
  for (const row of activities) {
    const stats = periods.get(row.activity_id);
    if (!stats || row.activity_type?.toUpperCase() !== "INSPECTION") continue;
    const flag = row.violation_found || "";
    if (linked.has(row.activity_id) || /^y(es)?$/i.test(flag)) stats.total++;
    else if (/^no?$/i.test(flag)) { stats.total++; stats.clean++; }
    else stats.unknown++;
  }
  const comparable = Math.min(latest.total, earlier.total) >= 2;
  const change = latest.clean * earlier.total - earlier.clean * latest.total;
  const summary = !comparable ? "Too few inspections to show a trend"
    : change === 0 ? "The share of inspections without violations stayed the same"
      : change > 0 ? "A larger share of inspections had no violations"
        : "A smaller share of inspections had no violations";
  return { earlier, latest, comparable, summary };
}

type Period = ReturnType<typeof inspectionTrend>["latest"];
export const fraction = (p: Period) => p.total ? `${p.clean} of ${p.total}` : "No results";

export function trendPanel(activities: InspectionRow[], findings: ViolationRow[], now: number) {
  const { earlier, latest, comparable, summary } = inspectionTrend(activities, findings, now);
  const row = (period: Period, label: string, start: number, end: number) => {
    const portion = period.total ? Math.round(period.clean * 100 / period.total) : 0;
    return `<div class="trend-row">
      <div><strong>${label}</strong><small>${day(start)} – ${day(end)}</small></div>
      ${period.total ? `<span class="trend-track" aria-hidden="true"><i style="width:${portion}%"></i></span>` : "<span></span>"}
      <span class="trend-count">${fraction(period)}</span>
    </div>`;
  };
  // The state publishes calendar days. Align the printed cutoffs with midnight UTC data.
  const middle = endOfDay(now) - year;
  return `<section class="trend" aria-labelledby="trend-title">
    <h2 id="trend-title">Inspection trends</h2>
    <p>${summary}.</p>
    <h3>Inspections without violations</h3>
    ${row(earlier, "Previous year", middle - year, middle - 86400000)}
    ${row(latest, "Latest year", middle, now)}
    ${!comparable || latest.unknown + earlier.unknown ? `<p class="trend-note">${!comparable ? "A trend needs at least two inspections with known results in each year." : ""}${earlier.unknown + latest.unknown ? " Pending or unknown results are excluded." : ""}</p>` : ""}
  </section>`;
}
