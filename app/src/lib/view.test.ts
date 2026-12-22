import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Place, Story } from "../types";
import { clampPan, coverScale, homeView, restSplit, toStage, zoomAt } from "./view";

const image = { w: 1840, h: 1380 };
const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];

describe("where the line comes to rest", () => {
  const stages = [
    { w: 390, h: 490 },
    { w: 704, h: 560 },
    { w: 1048, h: 730 },
    { w: 1528, h: 910 },
  ];

  it.each(stories.flatMap((s) => stages.map((stage) => ({ id: s.id, marks: s.marks.filter((m) => !m.on), stage }))))(
    "$id shows its first label on today's side in a $stage.w px stage",
    ({ marks, stage }) => {
      const view = homeView(marks, stage, image);
      const split = restSplit(marks, view, stage, image);
      const key = toStage(marks.find((m) => m.side === "now")!, view, stage, image);
      expect(split).toBeGreaterThanOrEqual(0.14);
      expect(split).toBeLessThanOrEqual(0.7);
      expect(key.x - split * stage.w).toBeGreaterThan(30);
      expect(key.x).toBeLessThan(stage.w - 30);
    },
  );

  it("ties each year's label to a picture that exists", () => {
    const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
    for (const s of stories) {
      const ids = places.find((p) => p.id === s.id)!.stops.slice(1).map((p) => p.id);
      for (const m of s.marks) if (m.on) expect(ids).toContain(m.on);
    }
  });

  it("rests in the middle when there is no label", () => {
    const stage = { w: 1000, h: 750 };
    expect(restSplit([], homeView([], stage, image), stage, image)).toBe(0.5);
  });
});

describe("the picture always fills the stage", () => {
  it("scales by the longer need", () => {
    expect(coverScale({ w: 1840, h: 690 }, image)).toBe(1);
    expect(coverScale({ w: 390, h: 690 }, image)).toBe(0.5);
  });

  it("never leaves a gap at an edge", () => {
    const stage = { w: 390, h: 690 };
    const far = clampPan({ x: 5000, y: 5000, zoom: 1 }, stage, image);
    expect(toStage({ x: 0, y: 0 }, far, stage, image).x).toBeCloseTo(0);
    const other = clampPan({ x: -5000, y: -5000, zoom: 1 }, stage, image);
    expect(toStage({ x: image.w, y: image.h }, other, stage, image).x).toBeCloseTo(stage.w);
    expect(toStage({ x: image.w, y: image.h }, other, stage, image).y).toBeCloseTo(stage.h);
  });

  it("keeps the point under the pointer still while zooming", () => {
    const stage = { w: 1200, h: 800 };
    const start = clampPan({ x: 0, y: 0, zoom: 1.5 }, stage, image);
    const mark = { x: 900, y: 700 };
    const at = toStage(mark, start, stage, image);
    const after = zoomAt(start, 2.4, at, stage, image);
    expect(toStage(mark, after, stage, image).x).toBeCloseTo(at.x, 3);
    expect(toStage(mark, after, stage, image).y).toBeCloseTo(at.y, 3);
  });

  it("limits the zoom", () => {
    const stage = { w: 1200, h: 800 };
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, 99, { x: 0, y: 0 }, stage, image).zoom).toBe(5);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, 0.1, { x: 0, y: 0 }, stage, image).zoom).toBe(1);
  });
});
