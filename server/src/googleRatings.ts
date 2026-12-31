import googleProfile from "../../google-profile.js";
import { matchedAggregate, type GoogleListing } from "./googleReviewScore.js";
import type { FacilityRow } from "./queries.js";
import { createRateLimiter } from "./rateLimit.js";

// Explicitly opted-in, reviewed place IDs only. No text searches, background
// collection, or database writes. A missing rating must never block a record.
export function googleRatings(env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const key = env.GOOGLE_PLACES_API_KEY?.trim();
  const useForGrade = env.GOOGLE_PLACES_USE_FOR_GRADE === "true";
  const ids = new Map<string, string>();
  if (key && env.GOOGLE_PLACES_BY_OPERATION) {
    try {
      const map = JSON.parse(env.GOOGLE_PLACES_BY_OPERATION);
      if (map && typeof map === "object" && !Array.isArray(map)) {
        for (const [operation, id] of Object.entries(map)) {
          if (typeof id === "string" && /^[a-zA-Z0-9_-]{1,255}$/.test(id)) ids.set(operation, id);
        }
      }
    } catch {
      console.warn("Ignoring invalid GOOGLE_PLACES_BY_OPERATION configuration");
    }
  }
  const limiter = createRateLimiter({ windowMs: 60_000, max: 20 });
  function placeId(facility: FacilityRow) {
    const id = ids.get(facility.operation_number);
    if (!id || !facility.city?.trim() || !/^\d{5}/.test(String(facility.zipcode ?? "").trim())) return;
    return googleProfile(facility) ? id : undefined;
  }
  const lookup = async (facility: FacilityRow, ip: string): Promise<GoogleListing | undefined> => {
    const id = placeId(facility);
    if (!key || !id || !limiter.check(ip).ok) return;
    try {
      const response = await request("https://places.googleapis.com/v1/places/" + id, {
        redirect: "error",
        signal: AbortSignal.timeout(1100),
        cache: "no-store",
        headers: {
          "X-Goog-Api-Key": key,
          "X-Goog-FieldMask": "id,displayName,formattedAddress,businessStatus,rating,userRatingCount,attributions",
        },
      });
      if (!response.ok) return;
      const place = await response.json();
      // This small display only supports Google's own attribution.
      if (
        place?.id !== id ||
        place.businessStatus === "CLOSED_PERMANENTLY" ||
        place.businessStatus === "FUTURE_OPENING" ||
        (place.attributions != null && (!Array.isArray(place.attributions) || place.attributions.length))
      )
        return;
      const name = place.displayName?.text;
      const address = place.formattedAddress;
      if (typeof name !== "string" || typeof address !== "string") return;
      // Never copy a score switch, reviews or other unrequested fields from Google.
      return matchedAggregate(facility, {
        id,
        name,
        address,
        rating: place.rating,
        userRatingCount: place.userRatingCount,
        ...(useForGrade ? { useForGrade: true as const } : {}),
      });
    } catch {
      // A timeout, API error, or malformed reply leaves the original Maps link.
      return;
    }
  };
  // Directory searches should not request dozens of billable place details.
  lookup.canScore = (facility: FacilityRow) => useForGrade && !!placeId(facility);
  return lookup;
}
