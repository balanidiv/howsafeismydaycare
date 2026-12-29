// Rebuild with node map/shapes.mjs when updating us-atlas.
import { writeFileSync } from "node:fs";
import { feature, mesh, merge } from "topojson-client";
import { geoPath } from "d3-geo";
import atlas from "us-atlas/counties-albers-10m.json" with { type: "json" };
const path = geoPath().digits(2);
const states = feature(atlas, atlas.objects.states).features;
const tx = states.find((s) => s.id === "48");
const counties = mesh(
  atlas,
  atlas.objects.counties,
  (a, b) => a !== b && a.id.startsWith("48") && b.id.startsWith("48"),
);
const shapes = {
  states: path(mesh(atlas, atlas.objects.states, (a, b) => a !== b)),
  land: path(
    merge(
      atlas,
      atlas.objects.states.geometries.filter(
        (s) => !["02", "15"].includes(s.id),
      ),
    ),
  ),
  insets: path(
    merge(
      atlas,
      atlas.objects.states.geometries.filter((s) =>
        ["02", "15"].includes(s.id),
      ),
    ),
  ),
  texas: path(tx),
  counties: path(counties),
};
writeFileSync("map/shapes.json", JSON.stringify(shapes) + "\n");
