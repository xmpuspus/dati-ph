import { geoMercator, geoPath, type GeoProjection } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { Spot } from "./game";

export type Shapes = Topology<{ provinces: GeometryCollection<{ name: string }> }>;
type Rect = { width: number; height: number };

export const MAP = { w: 460, h: 720 };
const EDGE = 14;

export function drawMap(shapes: Shapes): { project: GeoProjection; land: string; borders: string } {
  const all = feature(shapes, shapes.objects.provinces);
  const project = geoMercator().fitExtent(
    [
      [EDGE, EDGE],
      [MAP.w - EDGE, MAP.h - EDGE],
    ],
    all,
  );
  const draw = geoPath(project);
  return {
    project,
    land: draw(all) ?? "",
    borders: draw(mesh(shapes, shapes.objects.provinces, (a, b) => a !== b)) ?? "",
  };
}

/** The map keeps its shape inside its box, so there can be empty bands on two sides. */
function fit(box: Rect) {
  const k = Math.min(box.width / MAP.w, box.height / MAP.h);
  return { k, x: (box.width - MAP.w * k) / 2, y: (box.height - MAP.h * k) / 2 };
}

export function boxToMap(p: { x: number; y: number }, box: Rect) {
  const f = fit(box);
  return { x: (p.x - f.x) / f.k, y: (p.y - f.y) / f.k };
}

export function spotToBox(s: Spot, project: GeoProjection, box: Rect) {
  const f = fit(box);
  const [x, y] = project([s.lon, s.lat])!;
  return { x: f.x + x * f.k, y: f.y + y * f.k };
}
