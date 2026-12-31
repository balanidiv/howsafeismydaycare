import googleProfile from "../../google-profile.js";

// Only a matched, request-scoped profile summary belongs here. This type is
// deliberately separate from the stored community evidence and HHSC rows.
export type GoogleListing = {
  id: string;
  name: string;
  address: string;
  rating: number;
  userRatingCount: number;
  useForGrade?: true;
};
export const minimumReviews = 3;
type Facility = Record<string, unknown>;

export function matchedAggregate(facility: Facility, listing?: GoogleListing) {
  if (
    !listing ||
    typeof listing.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,255}$/.test(listing.id) ||
    typeof listing.name !== "string" ||
    !listing.name.trim() ||
    typeof listing.address !== "string" ||
    !listing.address.trim() ||
    !String(facility.city ?? "").trim() ||
    !/^\d{5}/.test(String(facility.zipcode ?? "").trim()) ||
    !Number.isFinite(listing.rating) ||
    listing.rating < 1 ||
    listing.rating > 5 ||
    !Number.isSafeInteger(listing.userRatingCount) ||
    listing.userRatingCount < 1
  )
    return;
  const link = googleProfile(facility as Parameters<typeof googleProfile>[0], listing);
  if (link && new URL(link.href).searchParams.get("query_place_id") === listing.id) return listing;
}

export function googleReviewScore(facility: Facility, listing?: GoogleListing) {
  const match = matchedAggregate(facility, listing);
  if (!match || match.useForGrade !== true) return null;
  // Google's overall rating has no 730-day filter. The count determines
  // eligibility only. It never increases the usual 15% weight.
  return {
    rating: match.rating,
    userRatingCount: match.userRatingCount,
    points: match.userRatingCount >= minimumReviews ? match.rating * 25 - 25 : null,
  };
}
