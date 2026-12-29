import type { MapPin } from "../src/mapData.js";
import type { Entry } from "./previewData.js";

// Deliberately fictional placements for the demo. No lookup of real providers.
const coordinates: [number, number][] = [
  [-97.76, 30.25],
  [-97.74, 30.24],
  [-97.8, 30.2],
  [-97.745, 30.27],
  [-97.81, 30.218],
  [-97.77, 30.34],
  [-97.75, 30.23],
  [-97.71, 30.26],
  [-97.74, 30.28],
  [-97.72, 30.27],
  [-97.78, 30.25],
  [-97.758, 30.35],
  [-96.8, 32.78],
  [-95.37, 29.76],
  [-98.49, 29.42],
  [-97.33, 32.75],
];
export function previewPins(rows: Entry[]): MapPin[] {
  return rows.map(({ facility: f }, i) => ({
    id: f.operation_number,
    name: f.operation_name!,
    city: f.city!,
    zip: f.zipcode!,
    point: coordinates[i],
    precision: "demo",
  }));
}
