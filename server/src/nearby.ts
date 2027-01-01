import type { Express } from "express";
import { asyncHandler } from "./http.js";
import { createRateLimiter, clientIp } from "./rateLimit.js";
import { publicBaseUrl } from "./config.js";

export async function geocodeTexas(address: string, request = fetch) {
  const url = new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");
  url.search = new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" }).toString();
  const response = await request(url, {
    signal: AbortSignal.timeout(6000),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Address lookup unavailable");
  const data = await response.json();
  const all = data?.result?.addressMatches;
  if (!Array.isArray(all)) throw new Error("Address lookup unavailable");
  const texas = all.filter((m) => m?.addressComponents?.state === "TX");
  if (texas.length !== 1) return null;
  const { x, y } = texas[0].coordinates || {};
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < -106.7 || x > -93.45 || y < 25.8 || y > 36.51)
    return null;
  // Use the same rounded search area as the device option. Discard the match and street.
  return [Number(x.toFixed(2)), Number(y.toFixed(2))];
}

export function registerNearby(app: Express, env: NodeJS.ProcessEnv, request?: typeof fetch) {
  const lookup = createRateLimiter({ max: 10, windowMs: 60_000 });
  app.post("/nearby/address", asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.get("origin") !== publicBaseUrl(env) || !req.is("application/json"))
      return res.sendStatus(403);
    const limit = lookup.check(clientIp(req));
    if (!limit.ok) return res.set("Retry-After", String(limit.retryAfterSec)).sendStatus(429);
    const address = typeof req.body?.address === "string" ? req.body.address.trim() : "";
    if (address.length < 5 || address.length > 170 || /[\x00-\x1f<>@]/.test(address) ||
        !/\d/.test(address) || !/[a-z]/i.test(address)) return res.sendStatus(400);
    try {
      const point = await geocodeTexas(address, request);
      if (!point) return res.status(422).json({ error: "Use a full Texas street address with city or ZIP code." });
      return res.json({ point });
    } catch {
      // A network exception can contain the submitted address. Never write it to logs.
      return res.status(503).json({ error: "Try a ZIP code while address search is unavailable." });
    }
  }));
}
