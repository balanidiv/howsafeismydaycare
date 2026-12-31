import googleProfile from "../../google-profile.js";
import type { GoogleListing } from "./daycareProfile.js";
import type { FacilityRow } from "./queries.js";
import { createRateLimiter } from "./rateLimit.js";

// Explicitly opted-in, reviewed place IDs only. No text searches, background
// collection, or database writes. A missing rating must never block a record.
export function googleRatings(env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const key = env.GOOGLE_PLACES_API_KEY?.trim();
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
  return async (facility: FacilityRow, ip: string): Promise<GoogleListing | undefined> => {
    const id = ids.get(facility.operation_number);
    if (!key || !id || !googleProfile(facility) || !limiter.check(ip).ok) return;
    try {
      const response = await request("https://places.googleapis.com/v1/places/" + id, {
        redirect: "error",
        signal: AbortSignal.timeout(1100),
        cache: "no-store",
        headers: {
          "X-Goog-Api-Key": key,
          "X-Goog-FieldMask": "id,displayName,formattedAddress,rating,userRatingCount,attributions",
        },
      });
      if (!response.ok) return;
      const place = await response.json();
      // This small display only supports Google's own attribution.
      if (
        place?.id !== id ||
        (place.attributions != null && (!Array.isArray(place.attributions) || place.attributions.length))
      )
        return;
      const name = place.displayName?.text;
      const address = place.formattedAddress;
      if (typeof name !== "string" || typeof address !== "string") return;
      const listing = { id, name, address, rating: place.rating, userRatingCount: place.userRatingCount };
      const profile = googleProfile(facility, listing);
      if (profile && new URL(profile.href).searchParams.get("query_place_id") === id) return listing;
    } catch {
      // A timeout, API error, or malformed reply leaves the original Maps link.
      return;
    }
  };
}
