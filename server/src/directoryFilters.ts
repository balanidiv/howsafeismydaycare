import { defaultRadius, defaultTimes, roundedPoint, type DirectoryQuery, type Point } from "./directoryQuery.js";
import { gradeFacility } from "./grade.js";
import type { GoogleListing } from "./googleReviewScore.js";
import type { FacilityRow, InspectionRow, ViolationRow } from "./queries.js";

const providerTypes: Record<string, string> = {
  center: "Licensed Center",
  licensed: "Licensed Child-Care Home",
  registered: "Registered Child-Care Home",
  listed: "Listed Family Home",
};
const ages: Record<string, RegExp> = {
  infant: /^infants?$/i,
  toddler: /^toddlers?$/i,
  "pre-k": /^pre-k(?:indergarten)?$/i,
  school: /^school(?: age)?$/i,
};

function minutes(hour: string, minute: string, period: string) {
  return (Number(hour) % 12 + (period.toLowerCase() === "pm" ? 12 : 0)) * 60 + Number(minute);
}

function clock(time: string) {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

type Listing = Pick<FacilityRow, "operation_type" | "licensed_to_serve_ages" | "hours_of_operation" | "days_of_operation">;

function matchesHours(facility: Listing, { hours, dropoff, pickup }: DirectoryQuery) {
  if (hours === "weekend") return /\b(sat|sun)\b/i.test(facility.days_of_operation || "");
  const match = facility.hours_of_operation?.trim().match(
    /^(0?[1-9]|1[012]):([0-5]\d)\s*(am|pm)\s*(?:-|to|–)\s*(0?[1-9]|1[012]):([0-5]\d)\s*(am|pm)$/i,
  );
  if (!match) return false;
  const open = minutes(match[1], match[2], match[3]);
  const close = minutes(match[4], match[5], match[6]);
  if (open === close) return false;
  // Some 24-hour providers list 12:00 AM to 11:59 PM.
  const fullDay = open === 0 && close === 1439;
  if (hours === "custom") {
    const start = clock(dropoff || defaultTimes.dropoff);
    const end = clock(pickup || defaultTimes.pickup);
    if (start === end) return false;
    if (fullDay) return true;
    // An overnight shift can also cover a request entirely after midnight.
    const day = 24 * 60;
    const from = start < open ? start + day : start;
    const until = from + ((end - start + day) % day);
    return until <= (close < open ? close + day : close);
  }
  if (hours === "early") return open <= 7 * 60;
  if (hours === "evening") return close >= 18 * 60 || close < open;
  return hours === "overnight" && (close < open || fullDay);
}

function matchesProfile(f: Listing, query: DirectoryQuery) {
  if (query.type && providerTypes[query.type] !== f.operation_type) return false;
  const age = query.age && ages[query.age];
  if (age && !f.licensed_to_serve_ages?.split(",").some((a) => age.test(a.trim()))) return false;
  return !query.hours || matchesHours(f, query);
}

function distanceMiles([x1, y1]: Point, [x2, y2]: Point): number {
  const rad = Math.PI / 180;
  const h = Math.sin((y2 - y1) * rad / 2) ** 2 +
    Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin((x2 - x1) * rad / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}

// Profiles and distance are inexpensive. Narrow and order the complete set
// first so that every page, including the first, shows the nearest matches.
export function filterProfiles<T extends { facility: Listing }>(
  rows: T[],
  query: DirectoryQuery,
  pointFor: (row: T) => Point | null,
  zipCenter?: Point | null,
): (T & { miles?: number })[] {
  if (query.invalidNear) return [];
  const filtered = rows.filter(({ facility }) => matchesProfile(facility, query));
  if (!query.near) return filtered;
  const origin = roundedPoint(query.near) ?? zipCenter;
  if (!origin) return [];
  const nearby: (T & { miles: number })[] = [];
  for (const row of filtered) {
    const point = pointFor(row);
    if (!point) continue;
    const miles = distanceMiles(origin, point);
    if (miles <= (query.radius ?? defaultRadius)) nearby.push({ ...row, miles });
  }
  return nearby.sort((a, b) => a.miles - b.miles);
}

export function gradeKey(g: { score: number | null; letter: string | null }) {
  return g.score === null || !g.letter ? "none" : g.letter;
}

// In-memory preview rows already have their inspections and any demo rating.
// Live searches use the same rubric in batches before taking the page.
export function filterDirectory<T extends {
  facility: FacilityRow;
  inspections: InspectionRow[];
  violations: ViolationRow[];
  googleListing?: GoogleListing;
}>(
  rows: T[],
  query: DirectoryQuery,
  pointFor: (row: T) => Point | null,
  zipCenter?: Point | null,
) {
  const filtered = filterProfiles(rows, query, pointFor, zipCenter);
  if (!query.grade) return filtered;
  const now = Date.now();
  return filtered.filter((r) =>
    gradeKey(gradeFacility(r.facility, r.inspections, r.violations, now, r.googleListing).grade) === query.grade,
  );
}
