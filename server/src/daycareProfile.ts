import googleProfile from "../../google-profile.js";
import { escapeHtml as esc } from "./html.js";
import { icon, stars } from "./daycareIcons.js";
import { gradeFacility } from "./grade.js";
import type { GoogleListing } from "./googleReviewScore.js";
import { type FacilityRow, type InspectionRow, type ViolationRow, licenseStatus } from "./queries.js";

// Only shorten the state export's known "CITY TX- ZIP ZIP4" suffix. Keep the
// source text in the full file and leave any mixed-case or unfamiliar address alone.
function titleWords(value: string) {
  if (value !== value.toUpperCase()) return value;
  return value
    .replace(/[A-Z]+/g, (word) =>
      /^(?:NW|NE|SE|SW|TX|US|FM|RM|SH|IH|MLK|PO|RR|CR|N|S|E|W)$/.test(word)
        ? word
        : word[0] + word.slice(1).toLowerCase(),
    )
    .replace(/(\d)(St|Nd|Rd|Th)\b/g, (_, digit, suffix) => digit + suffix.toLowerCase());
}
export function displayCity(value: string) {
  return titleWords(value).replace(/\bMc([a-z])/g, (_, initial) => "Mc" + initial.toUpperCase());
}

export function publicArea(facility: { city: string | null; zipcode?: string | null }) {
  const city = displayCity(facility.city?.trim() || "");
  const zip = facility.zipcode?.trim().match(/^\d{5}/)?.[0] || "";
  return [city, `TX ${zip}`.trim()].filter(Boolean).join(", ");
}
export function recordAddress(source: string, city: string | undefined) {
  if (!city) return source;
  const match = /^(.*) TX-\s*(\d{5})(?:[ -]\d{4})?$/i.exec(source);
  if (!match || !match[1].toUpperCase().endsWith(" " + city.toUpperCase())) return source;
  const street = match[1].slice(0, -city.length).trim().replace(/,$/, "");
  return `${titleWords(street)}, ${displayCity(city)}, TX ${match[2]}`;
}

export function googleReviews(facility: FacilityRow, sample: boolean, listing?: GoogleListing) {
  const profile = googleProfile(facility, listing);
  if (!profile) return "";
  // Matching may need the street internally. Never publish a home street in a Maps URL.
  const maps = new URL(profile.href);
  if (facility.operation_type !== "Licensed Center")
    maps.searchParams.set("query", `${facility.operation_name}, ${publicArea(facility)}`);
  const href = sample ? `/demo/profile/${encodeURIComponent(facility.operation_number)}` : maps.href;
  const attributes = sample ? 'title="Google profile demo"' : 'target="_blank" rel="noopener noreferrer"';
  if (!listing || !maps.searchParams.has("query_place_id")) {
    return `<a class="google-profile" href="${esc(href)}" ${attributes}>${profile.label} ${icon("out")}</a>`;
  }
  const value = Number(listing.rating.toFixed(1));
  const total = listing.userRatingCount;
  return `<a class="google-profile reviews" href="${esc(href)}" ${attributes}>
    <span class="score">${value.toFixed(1)}<span class="sr"> out of five</span></span>
    ${stars(value)}
    <span class="google">${total.toLocaleString("en-US")} ${total === 1 ? "review" : "reviews"} on <span translate="no">Google Maps</span></span>${icon("out")}
  </a>`;
}

// Only compare fictional records, preserving every other input and safety limit.
export function sampleReviewComparison(
  record: { facility: FacilityRow; inspections: InspectionRow[]; violations: ViolationRow[] },
  grade: ReturnType<typeof gradeFacility>["grade"],
  now: number,
) {
  const { facility, inspections, violations } = record;
  const baseline = gradeFacility(facility, inspections, violations, now).grade;
  if (baseline.score === null || grade.score === null) return "";
  return `<div class="review-comparison">
    <p>Without reviews <strong>${baseline.letter} · ${baseline.score}/100</strong></p>
    <p>With reviews <strong>${grade.letter} · ${grade.score}/100</strong></p>
  </div>`;
}

export function hoursOfDay(value: string | null) {
  return (value || "Not listed")
    .replace(
      /\b0?(\d{1,2}):(\d{2})\s*(am|pm)\b/gi,
      (_, hour, minute, period) => `${hour}:${minute} ${period.toLowerCase()}`,
    )
    .replace(/\s*(?:-| to )\s*/i, " – ");
}

export function careAges(raw: string | null) {
  const allAges = raw?.replace(/,\s*/g, ", ").trim() || "Not listed";
  const ages = new Map([
    ["Infant, Toddler, Pre-Kindergarten, School", "Infants to school age"],
    ["Infant, Toddler, Pre-Kindergarten", "Infants to pre-K"],
    ["Infants, Toddlers, Pre-K", "Infants to pre-K"],
    ["Toddler, Pre-Kindergarten, School", "Toddlers to school age"],
    ["Pre-Kindergarten, School", "Pre-K to school age"],
  ]);
  return ages.get(allAges) || allAges;
}

export function careDays(raw: string | null) {
  const days = raw?.replace(/,\s*/g, ", ").trim() || "";
  return (
    days === "Mon, Tue, Wed, Thu, Fri"
      ? "Weekdays"
      : days === "Mon, Tue, Wed, Thu, Fri, Sat, Sun"
        ? "Every day"
        : days);
}

export function daycareDetails(f: FacilityRow, officialUrl: string, allAges: string, days: string) {
  const visibleAges = careAges(allAges);
  const schedule = careDays(days);
  const shortDays = schedule !== days ? schedule : "";
  const cap = f.total_capacity;
  const facts = [
    ["Status", licenseStatus(f)],
    ["Type", f.operation_type === "Licensed Center" ? "Licensed center" : f.operation_type || "Not listed"],
    ["Ages", visibleAges, visibleAges !== allAges ? "Ages " + allAges : ""],
    ["Capacity", cap ? cap + (cap === "1" ? " child" : " children") : "Not listed"],
    ...(!shortDays && days ? [["Days", days]] : []),
    [shortDays || "Hours", hoursOfDay(f.hours_of_operation), shortDays ? days : ""],
  ];
  const number = esc(f.operation_number);
  const shortNumber = /^(\d+)-\s*\d+$/.exec(f.operation_number)?.[1];
  const original = shortNumber ? `<p class="small">HHSC may show this as operation #${shortNumber}.</p>` : "";
  const actions = [f.corrective_action, f.adverse_action].map((value) =>
    /^y(es)?$/i.test(value || "") ? "Yes" : /^no?$/i.test(value || "") ? "No" : "Not listed",
  );
  const bothNegative = actions.every((value) => value === "No");
  const active = actions.includes("Yes");
  const enforcement = bothNegative
    ? "No active corrective or adverse actions."
    : `Corrective action? ${actions[0]}. Adverse action? ${actions[1]}.`;
  const licenseType = /^licensed/i.test(f.operation_type || "") ? "License" : "Operation";
  return `<section class="about" aria-labelledby="daycare-details">
    <h2 id="daycare-details">Daycare details</h2>
    <dl class="facts">${facts
      .map(
        ([key, value, source]) =>
          `<div${source ? ` title="${esc(source)}"` : ""}><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`,
      )
      .join("")}</dl>
    <div class="license"><a class="link" ${officialUrl}>${licenseType} #${number} ${icon("out")}</a>${original}</div>
    <p class="enforcement${active ? " critical" : ""}">${enforcement}</p>
  </section>`;
}
