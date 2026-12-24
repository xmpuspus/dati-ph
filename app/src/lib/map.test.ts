import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boxToMap, drawMap, keepOnMap, kmToMap, MAP, spotToBox, type Shapes } from "./map";
import { whereIs } from "./where";

const shapes = JSON.parse(readFileSync("public/game/provinces.json", "utf8")) as Shapes;

it("map.ts loads without a bundler, because scripts/demo-record.mjs reads it in plain Node", () => {
  // Node does not find "./game" without its ending. A type import disappears before that.
  expect(readFileSync("src/lib/map.ts", "utf8")).not.toMatch(/^import (?!type )[^;]*from "\.\//m);
});

describe("the guess map", () => {
  const { project, land } = drawMap(shapes);

  it("draws the winning ring at the true distance", () => {
    const cebu = { lon: 123.9, lat: 10.3 };
    const north = { lon: 123.9, lat: 10.3 + 25 / 111.19 };
    const gap = project([cebu.lon, cebu.lat])![1] - project([north.lon, north.lat])![1];
    expect(kmToMap(25, cebu.lat, project)).toBeCloseTo(gap, 1);
  });

  it("stops the pin at the edge of the map", () => {
    const cebu = { lon: 123.9, lat: 10.3 };
    expect(keepOnMap(cebu, project)).toEqual(cebu);
    for (const far of [
      { lon: 122, lat: 91 },
      { lon: 122, lat: -40 },
      { lon: 60, lat: 12 },
      { lon: 175, lat: 12 },
    ]) {
      const kept = keepOnMap(far, project);
      const [x, y] = project([kept.lon, kept.lat])!;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(MAP.w);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(MAP.h);
    }
  });

  it.each([
    [{ lon: 120.6, lat: 15.49 }, "Tarlac", false],
    [{ lon: 125.54, lat: 8.95 }, "Butuan", false],
    [{ lon: 123.9, lat: 10.45 }, "Cebu", false],
    [{ lon: 119.3, lat: 15.5 }, "Zambales", true],
    [{ lon: 122.6, lat: 20.6 }, "Batanes", true],
  ] as const)("names the province at %o, or the nearest one", (spot, province, sea) => {
    expect(whereIs(spot, shapes)).toEqual({ province, sea });
  });

  it("draws the land and keeps every province inside the frame", () => {
    expect(land.length).toBeGreaterThan(10_000);
    for (const [lon, lat] of [
      [121.97, 20.45],
      [119.9, 5.0],
      [126.5, 7.3],
      [117.0, 8.0],
    ] as const) {
      const [x, y] = project([lon, lat])!;
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(MAP.w);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(MAP.h);
    }
  });

  it.each([
    { width: 422, height: 380 },
    { width: 358, height: 520 },
    { width: 460, height: 720 },
  ])("gives back the same place after a tap in a $width by $height box", (box) => {
    const cebu = { lon: 123.9, lat: 10.3 };
    const p = boxToMap(spotToBox(cebu, project, box), box);
    const [lon, lat] = project.invert!([p.x, p.y])!;
    expect(lon).toBeCloseTo(cebu.lon, 6);
    expect(lat).toBeCloseTo(cebu.lat, 6);
  });
});
