import { icon, stars, wordmark } from "../src/daycareIcons.js";
import { sampleReviewComparison } from "../src/daycareProfile.js";
import { gradeFacility } from "../src/grade.js";
import { escapeHtml as esc, layout } from "../src/html.js";
import { rubric } from "../src/rubric.js";
import type { Entry } from "./previewData.js";

// The live site links to Maps. Only the fictional preview shows this calculator.
export function previewReviews(record: Entry, env: NodeJS.ProcessEnv) {
  const { facility, inspections, violations, googleListing } = record;
  const now = Date.now();
  const { scoringReviews: reviews, grade } = gradeFacility(
    facility,
    inspections,
    violations,
    now,
    googleListing,
  );
  const weight = rubric.reviews[0];
  const used = reviews?.points != null ? Number(((weight * 100) / grade.coverage).toFixed(2)) : 0;
  const missing = grade.parts.filter((part) => part.value === null);
  const onlyRedditMissing = missing.length === 1 && missing[0].name === rubric.reddit[1];
  const back = `/tx/${encodeURIComponent(facility.operation_number)}?q=${encodeURIComponent(facility.city || "")}`;
  const number = `<input type="hidden" name="number" value="${esc(facility.operation_number)}">`;
  const total = reviews?.userRatingCount;
  const count = `${total} fictional ${total === 1 ? "review" : "reviews"}`;
  const score = reviews?.points != null ? Number(reviews.points.toFixed(1)) : null;
  const breakdown = reviews
    ? `<div class="star-summary">
      <div>
        <div aria-hidden="true"><strong>${reviews.rating.toFixed(1)}</strong>${stars(reviews.rating)}</div>
        <span class="sr">${reviews.rating.toFixed(1)} out of 5 from ${count}.</span>
        <span aria-hidden="true">${count}</span>
      </div>
      <dl>
        <div><dt>Review score</dt><dd>${score === null ? "Excluded" : score + "/100"}</dd></div>
        <div><dt>Usual weight</dt><dd>${weight}%</dd></div>
        <div><dt>Weight used</dt><dd>${used}%</dd></div>
      </dl>
    </div>`
    : "<p>This sample has no Google rating.</p>";
  const impact =
    reviews && score !== null
      ? `<h2>How reviews affect the grade</h2>
       <p>Each star above one earns 25 points. An overall rating of ${reviews.rating.toFixed(1)} earns <strong>${score} out of 100</strong> for reviews.</p>
       ${sampleReviewComparison(record, grade, now)}
       ${
         onlyRedditMissing
           ? `<p>With no Reddit score, the weights add up to ${grade.coverage}%. Google reviews account for ${weight} ÷ ${grade.coverage}, or ${used}% of the grade.</p>`
           : ""
       }
       ${grade.reason ? `<p>${esc(grade.reason)}. The score can’t exceed ${grade.limit}.</p>` : ""}`
      : `<p>At least three ratings are needed for Google reviews to count. ${grade.score === null ? "No score is available." : `The grade stays at <strong>${grade.letter} · ${grade.score}/100</strong>.`}</p>`;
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
      <details class="rating-trial">
        <summary>Try a different rating</summary>
        <form method="post" action="/demo/rating">${number}
          <label>Average out of 5<input name="rating" type="number" inputmode="decimal" min="1" max="5" step="0.1" value="${reviews?.rating.toFixed(1) ?? ""}" required></label>
          <label>Rating count<input name="count" type="number" inputmode="numeric" min="1" max="999999" step="1" value="${total ?? ""}" required></label>
          <button class="action">Update sample</button>
        </form>
        <form method="post" action="/demo/rating/reset">${number}<button>Reset rating</button></form>
      </details>
      <a class="link" href="/about">How we grade daycares ${icon("forward")}</a>
    </main>`,
  });
}
