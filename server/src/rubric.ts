import type { Evidence } from "./community.js";

export const rubric = {
  inspections: [
    25,
    "Inspections",
    "Percent of dated inspections marked No for violations. A linked violation overrides a clean flag. Only inspections with a known result count.",
  ],
  count: [
    20,
    "Violation count",
    "Start at 100 and subtract 20 times the number of violations across all activity types divided by scored inspections. Use a divisor of at least one. Stop at zero.",
  ],
  risk: [
    35,
    "Severity",
    "High costs 30, Medium High 15, Medium or unknown 8, Medium Low 4 and Low 2. Subtract the largest penalty from 100, then subtract the sum of remaining penalties divided by scored inspections (minimum divisor one). Stop at zero. Corrected findings count.",
  ],
  reviews: [
    15,
    "Parent reviews",
    "One to five stars converts to 0, 25, 50, 75 or 100. Average the values.",
  ],
  reddit: [
    5,
    "Public Reddit comments",
    "A human codes each experience as negative (0), mixed (50) or positive (100). Average the values. Comments are opinions.",
  ],
} as const;
type Row = Record<string, unknown>;
const cost: Record<string, number> = { HIGH: 30, "MEDIUM HIGH": 15, MEDIUM: 8, "MEDIUM LOW": 4, LOW: 2 };
const level = (d: Row) =>
  String(d.standard_risk_level || "")
    .toUpperCase()
    .trim()
    .replace(/-/g, " ");
export function calculate(acts: Row[], defs: Row[], items: Evidence[], now = Date.now()) {
  const start = now - 730 * 86400000;
  const dated = new Map(acts.map((a) => [a.activity_id, Date.parse(String(a.activity_date))]));
  const recent = (date: number) => date >= start && date <= now;
  const missing = (d: Row) =>
    !d.activity_id || !Number.isFinite(dated.get(d.activity_id)) || dated.get(d.activity_id)! > now;
  const violations = defs.filter((d) => !missing(d) && recent(dated.get(d.activity_id)!));
  const linked = new Set(violations.map((d) => d.activity_id));
  const missingFinding = acts.some(
    (a) => recent(dated.get(a.activity_id)!) &&
      /^y(es)?$/i.test(String(a.violation_found)) && !linked.has(a.activity_id),
  );
  const inspections = acts.filter(
    (a) =>
      String(a.activity_type).toUpperCase() === "INSPECTION" &&
      recent(Date.parse(String(a.activity_date))) &&
      (linked.has(a.activity_id) || /^(y(es)?|no?)$/i.test(String(a.violation_found))),
  );
  const n = inspections.length,
    v = violations.length;
  const clean = inspections.filter(
    (a) => !linked.has(a.activity_id) && /^no?$/i.test(String(a.violation_found)),
  ).length;
  const high = violations.filter((d) => level(d) === "HIGH");
  const uncorrectedHigh = high.some((d) => !d.corrected_date && !d.date_correction_verified);
  const incomplete = defs.filter(missing).length;
  const current = items.filter((i) => recent(Date.parse(i.published)));
  const stars = current.flatMap((i) => (i.kind === "review" ? [(i.stars - 1) * 25] : []));
  const comments = current.flatMap((i) =>
    i.kind === "reddit" ? [{ positive: 100, mixed: 50, negative: 0 }[i.sentiment]] : [],
  );
  function part(key: keyof typeof rubric, value: number | null, detail: string) {
    const [weight, name] = rubric[key];
    return { name, weight, value: value === null ? null : Math.max(0, value), detail };
  }
  const opinions = (key: "reviews" | "reddit", values: number[]) =>
    part(
      key,
      values.length >= 3 ? values.reduce((a, b) => a + b, 0) / values.length : null,
      values.length + " eligible" + (values.length < 3 ? " · 3 required" : ""),
    );
  const divisor = Math.max(1, n);
  const penalties = violations.map((d) => cost[level(d)] ?? 8);
  const worst = Math.max(0, ...penalties);
  const severity = 100 - worst - (penalties.reduce((sum, v) => sum + v, 0) - worst) / divisor;
  const parts = [
    part(
      "inspections",
      n ? (100 * clean) / n : null,
      n ? clean + " of " + n + " clean" : "No scored inspections",
    ),
    part("count", n || v ? 100 - (20 * v) / divisor : null, v + " dated"),
    part("risk", n || v ? severity : null, high.length + " High"),
    opinions("reviews", stars),
    opinions("reddit", comments),
  ];
  const coverage = parts.reduce((sum, p) => sum + (p.value === null ? 0 : p.weight), 0);
  const raw = coverage
    ? Math.round(parts.reduce((sum, p) => sum + (p.value ?? 0) * p.weight, 0) / coverage)
    : null;
  const reason = uncorrectedHigh
    ? "High finding with no recorded correction"
    : !n
      ? "No dated inspection in the last 24 months with a known result"
      : incomplete
        ? "Unmatched or undated finding"
        : high.length
          ? "High finding in the last 24 months"
          : "";
  const limit = uncorrectedHigh ? 59 : !n || incomplete ? 79 : high.length ? 89 : 100;
  const score = raw === null ? null : Math.min(raw, limit);
  const letter =
    score === null
      ? "C"
      : score >= 90
        ? "A"
        : score >= 80
          ? "B"
          : score >= 70
            ? "C"
            : score >= 60
              ? "D"
              : "F";
  const provisional = coverage < 100 || !n || !!incomplete || missingFinding;
  const label =
    score === null
      ? "Provisional grade · No scorable evidence"
      : provisional
        ? "Provisional grade"
        : "HowSafe grade";
  const driver = high.length
    ? high.length + " severe violation" + (high.length === 1 ? "" : "s") + " in the last 24 months"
    : missingFinding
      ? (reason ? reason + ". " : "") + "A reported violation has no linked finding"
      : reason || v + " violation" + (v === 1 ? "" : "s") + " in the last 24 months";
  return {
    grade: {
      letter,
      score,
      raw,
      coverage,
      parts,
      reason,
      limit,
      provisional,
      label,
      cls: "g-" + letter,
      uncorrectedHigh,
      missingFinding,
    },
    driver,
  };
}
