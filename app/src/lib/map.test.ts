import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boxToMap, drawMap, MAP, spotToBox, type Shapes } from "./map";

const shapes = JSON.parse(readFileSync("public/game/provinces.json", "utf8")) as Shapes;

describe("the guess map", () => {
  const { project, land } = drawMap(shapes);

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
