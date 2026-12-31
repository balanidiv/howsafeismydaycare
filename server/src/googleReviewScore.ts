import googleProfile from "../../google-profile.js";
import type { Evidence, GoogleReviewBatch } from "./community.js";

type Facility = Record<string, unknown>;
export const minimumReviews = 3;

export function matchesLocation(facility: Facility, profile: GoogleReviewBatch["profile"]) {
  if (
    !profile?.id ||
    !profile.name ||
    !profile.address ||
    !String(facility.city ?? "").trim() ||
    !/^\d{5}/.test(String(facility.zipcode ?? "").trim())
  )
    return false;
  const link = googleProfile(facility as Parameters<typeof googleProfile>[0], profile);
  return !!link && new URL(link.href).searchParams.get("query_place_id") === profile.id;
}

// Only the licensed set is eligible. A Places lifetime average has no
// review dates or contributor IDs and cannot stand in for these records.
// Check identity again on every render in case the Texas record has moved.
export function googleReviewScore(facility: Facility, items: Evidence[], start: number, now: number) {
  const batches = items.filter((e) => e.kind === "google-reviews");
  if (batches.length !== 1) return null;
  const batch = batches[0];
  if (
    batch.scoreUseApproved !== true ||
    !Array.isArray(batch.ratings) ||
    !matchesLocation(facility, batch.profile)
  )
    return null;
  const contributors = new Set<string>();
  const reviews = new Set<string>();
  const distribution = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const rating of batch.ratings) {
    const date = Date.parse(rating.published);
    if (!Number.isFinite(date) || date < start || date > now) continue;
    if (
      !rating.contributorKey ||
      !rating.sourceId ||
      contributors.has(rating.contributorKey) ||
      reviews.has(rating.sourceId) ||
      !Number.isInteger(rating.stars) ||
      rating.stars < 1 ||
      rating.stars > 5
    )
      return null;
    contributors.add(rating.contributorKey);
    reviews.add(rating.sourceId);
    distribution[rating.stars - 1]++;
    sum += rating.stars;
  }
  const count = contributors.size;
  if (!count) return null;
  return {
    ...batch.profile,
    userRatingCount: count,
    rating: sum / count,
    distribution,
    points: count >= minimumReviews ? ((sum - count) * 25) / count : null,
  };
}
