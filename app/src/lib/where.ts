import { geoContains } from "d3-geo";
import { feature } from "topojson-client";
import { distanceKm, type Spot } from "./game";
import type { Shapes } from "./map";

/** Names the province under a spot. For a spot in the sea, it names the nearest province. */
export function whereIs(s: Spot, shapes: Shapes): { province: string; sea: boolean } {
  const all = feature(shapes, shapes.objects.provinces).features;
  const at: [number, number] = [s.lon, s.lat];
  const on = all.find((f) => geoContains(f, at));
  if (on) return { province: on.properties.name, sea: false };
  let near = { province: "", km: Infinity };
  for (const f of all) {
    // Every point of every outline. The map is small enough to read it all after each key press.
    for (const [lon, lat] of (f.geometry as { coordinates: unknown[][] }).coordinates.flat(
      f.geometry.type === "MultiPolygon" ? 2 : 1,
    ) as [number, number][]) {
      const km = distanceKm(s, { lon, lat });
      if (km < near.km) near = { province: f.properties.name, km };
    }
  }
  return { province: near.province, sea: true };
}
