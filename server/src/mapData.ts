import { readFileSync } from "node:fs";
import type pg from "pg";
import { DAYCARE_TYPES } from "./config.js";
import { sha256Hex } from "./hash.js";
import type { FacilityRow } from "./queries.js";

type XY = [number, number];
type Location = Pick<
  FacilityRow,
  | "operation_number"
  | "operation_name"
  | "address_line"
  | "city"
  | "zipcode"
  | "operation_type"
> & {
  geo?: { longitude?: string; latitude?: string } | null;
};
export type MapPin = {
  id: string;
  name: string;
  city: string;
  zip: string;
  point: XY | null;
  precision: "site" | "zip" | "city" | "unknown" | "demo";
};

const index: Record<
  "sites" | "areas" | "cities",
  Record<string, XY>
> = JSON.parse(
  readFileSync(new URL("./map-index.json", import.meta.url), "utf8"),
);

export function zipCenter(zip: string): XY | null {
  return Object.hasOwn(index.areas, zip) ? index.areas[zip] : null;
}

export function mapPin(r: Location): MapPin {
  const id = r.operation_number;
  const city = r.city?.trim().toUpperCase() || "";
  const zip = r.zipcode?.match(/^\d{5}/)?.[0] || "";
  const base = { id, name: r.operation_name || "Daycare #" + id, city, zip };
  const area = index.areas[zip];
  const town = Object.hasOwn(index.cities, city) ? index.cities[city] : null;
  const street = r.address_line?.toUpperCase().replace(/[^A-Z0-9]/g, "");
  // Never put home care at residential coordinates or reuse a previous campus after a move.
  if (r.operation_type === "Licensed Center" && street && zip) {
    const key = sha256Hex([id, zip, street].join("|")).slice(0, 20);
    const source: XY = [Number(r.geo?.longitude), Number(r.geo?.latitude)];
    for (const point of [source, index.sites[key]]) {
      if (!point) continue;
      const [x, y] = point;
      if (!(x >= -106.7 && x <= -93.45 && y >= 25.8 && y <= 36.51)) continue;
      if (area && Math.hypot(x - area[0], y - area[1]) > 0.45) continue;
      return { ...base, point, precision: "site" };
    }
  }
  if (area) return { ...base, point: area, precision: "zip" };
  if (town) return { ...base, point: town, precision: "city" };
  return { ...base, point: null, precision: "unknown" };
}

export async function directoryPins(db: pg.Pool) {
  const result = await db.query<Location>(
    `SELECT operation_number, operation_name, operation_type,
    city, zipcode, address_line, raw->'location_address_geo' AS geo FROM facilities
    WHERE state='TX' AND removed_from_source=false
    AND operation_type = ANY($1::text[]) ORDER BY operation_name, operation_number`,
    [DAYCARE_TYPES],
  );
  return result.rows.map(mapPin);
}
