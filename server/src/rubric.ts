import type { Evidence } from "./community.js";
import { SITE_NAME } from "./config.js";
import { googleReviewScore, minimumReviews, type GoogleListing } from "./googleReviewScore.js";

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
    "Google reviews",
    "Use the overall Google rating for this location when at least three ratings are available. Subtract one star and multiply by 25. The number of ratings does not increase the weight.",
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
export function calculate(
  acts: Row[],
  defs: Row[],
  items: Evidence[],
  now = Date.now(),
  facility: Row = {},
  googleListing?: GoogleListing,
) {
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
  const scoringReviews = googleReviewScore(facility, googleListing);
  const reviewCount = scoringReviews?.userRatingCount ?? 0;
  const comments = items.flatMap((i) =>
    i.kind === "reddit" && recent(Date.parse(i.published))
      ? [{ positive: 100, mixed: 50, negative: 0 }[i.sentiment]] : [],
  );
  function part(key: keyof typeof rubric, value: number | null, detail: string) {
    const [weight, name] = rubric[key];
    return { name, weight, value: value === null ? null : Math.max(0, value), detail };
  }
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
    part("count", n || v ? 100 - (20 * v) / divisor : null, v + (v === 1 ? " dated violation" : " dated violations")),
    part("risk", n || v ? severity : null, high.length + (high.length === 1 ? " high-risk violation" : " high-risk violations")),
    part(
      "reviews",
      scoringReviews?.points ?? null,
      scoringReviews && reviewCount >= minimumReviews
        ? `${reviewCount} ratings · ${Number(scoringReviews.rating.toFixed(2))} of 5 overall`
        : reviewCount
          ? `${reviewCount} ${reviewCount === 1 ? "rating" : "ratings"} · ${minimumReviews} required`
          : "No eligible review data",
    ),
    part(
      "reddit",
      comments.length >= 3 ? comments.reduce((a, b) => a + b, 0) / comments.length : null,
      comments.length + " eligible" + (comments.length < 3 ? " · 3 required" : ""),
    ),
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
        : `${SITE_NAME} grade`;
  const driver = high.length
    ? high.length + " severe violation" + (high.length === 1 ? "" : "s") + " in the last 24 months"
    : missingFinding
      ? (reason ? reason + ". " : "") + "A reported violation has no linked finding"
      : reason || v + " violation" + (v === 1 ? "" : "s") + " in the last 24 months";
  return {
    scoringReviews,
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
