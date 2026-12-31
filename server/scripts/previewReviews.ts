import { icon, stars, wordmark } from "../src/daycareIcons.js";
import { sampleReviewComparison } from "../src/daycareProfile.js";
import { gradeFacility } from "../src/grade.js";
import { escapeHtml as esc, layout } from "../src/html.js";
import { rubric } from "../src/rubric.js";
import type { Entry } from "./previewData.js";

// All data and links on this page stay inside the fictional preview.
export function previewReviews(record: Entry, env: NodeJS.ProcessEnv) {
  const { facility, inspections, violations } = record;
  const now = Date.now();
  const { scoringReviews: reviews, grade } = gradeFacility(facility, inspections, violations, now);
  const weight = rubric.reviews[0];
  const used = grade.coverage ? Number(((weight * 100) / grade.coverage).toFixed(2)) : 0;
  const missing = grade.parts.filter((part) => part.value === null);
  const onlyRedditMissing = missing.length === 1 && missing[0].name === rubric.reddit[1];
  const back = `/tx/${encodeURIComponent(facility.operation_number)}?q=${encodeURIComponent(facility.city || "")}`;
  const breakdown = reviews
    ? `
    <div class="star-summary">
      <div>
        <div aria-hidden="true"><strong>${reviews.rating.toFixed(1)}</strong>${stars(Number(reviews.rating.toFixed(1)))}</div>
        <span class="sr">${reviews.rating.toFixed(1)} out of 5 from ${reviews.userRatingCount} fictional ${reviews.userRatingCount === 1 ? "review" : "reviews"}.</span>
        <span aria-hidden="true">${reviews.userRatingCount} fictional ${reviews.userRatingCount === 1 ? "review" : "reviews"}</span>
      </div>
      <dl aria-label="Ratings in the last 730 days">
      ${[5, 4, 3, 2, 1]
        .map((value) => {
          const count = reviews.distribution[value - 1];
          return `<div><dt>${value} ${value === 1 ? "star" : "stars"}</dt>
          <dd><span aria-hidden="true"><i style="width:${(100 * count) / reviews.userRatingCount}%"></i></span>${count}</dd></div>`;
        })
        .join("")}
      </dl>
    </div>`
    : "";
  const impact =
    reviews?.points != null
      ? `<h2>How reviews affect the grade</h2>
       <p>Each star above one earns 25 points. The average of ${reviews.rating.toFixed(2)} stars gives this daycare <strong>${Number(reviews.points.toFixed(1))} out of 100</strong> for reviews.</p>
       ${sampleReviewComparison(record, grade, now)}
       <p>Reviews normally count for ${weight}%.${
         onlyRedditMissing
           ? ` This record has too few Reddit comments, so reviews account for ${used}% of the available weight.`
           : missing.length
             ? ` Here they account for ${used}% of the available weight.`
             : ""
       }</p>`
      : `<p>At least three people must have rated this location in the past 730 days for reviews to count toward its grade.</p>`;
  return layout({
    env,
    title: "Google profile demo · HowSafe",
    daycarePage: true,
    body: `<header class="main-head">
      <nav class="wrap" aria-label="Main">
        <a class="home" href="/" aria-label="HowSafe home">${wordmark}</a>
        <a class="sample" href="/demo">Sample record</a>
        <a class="my-alerts" href="/alerts">${icon("bell")}My alerts</a>
      </nav>
    </header>
    <main id="content" tabindex="-1" class="wrap provider-record alert-hub review-sample">
      <a class="back-link" href="${esc(back)}">Back to daycare</a>
      <h1>Google reviews</h1>
      <p>${esc(facility.operation_name)}<br>${esc(facility.location_address)}</p>
      ${breakdown}
      ${impact}
      <a class="link" href="/about">How we grade daycares ${icon("forward")}</a>
    </main>`,
  });
}
