import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Place, Story } from "../types";
import { clampPan, coverScale, homeView, placeLabel, restSplit, toStage, zoomAt } from "./view";

const image = { w: 1840, h: 1380 };
const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];

describe("where the line comes to rest", () => {
  const stages = [
    { w: 844, h: 226 },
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
      expect(key.y).toBeGreaterThan(stage.h * 0.2);
      expect(key.y).toBeLessThan(stage.h * 0.8);
    },
  );

  it("ties each year's label to a picture that exists", () => {
    const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
    for (const s of stories) {
      const ids = places.find((p) => p.id === s.id)!.stops.map((p) => p.id);
      for (const m of s.marks) if (m.on) expect(ids).toContain(m.on);
      if (s.left) expect(ids.slice(1, -1)).toContain(s.left);
    }
  });

  it("shows the label of an earlier year without another move of the line", () => {
    for (const s of stories)
      for (const stage of stages) {
        const newest = s.marks.filter((m) => !m.on);
        const view = homeView(newest, stage, image);
        const line = restSplit(newest, view, stage, image) * stage.w;
        for (const m of s.marks.filter((n) => n.on && n.side === "now")) {
          const x = toStage(m, view, stage, image).x;
          expect(x - line, `${m.label} at ${stage.w} px`).toBeGreaterThan(34);
          expect(x, `${m.label} at ${stage.w} px`).toBeLessThan(stage.w - 24);
        }
      }
  });

  it("leaves room for the year of the old picture on a narrow stage", () => {
    const stage = { w: 320, h: 370 };
    for (const s of stories) {
      const marks = s.marks.filter((m) => !m.on);
      const line = restSplit(marks, homeView(marks, stage, image), stage, image) * stage.w;
      expect(line, s.id).toBeGreaterThanOrEqual(100);
    }
  });

  it("leaves room on both sides of the line when a frame asks for it", () => {
    for (const s of stories)
      for (const w of [320, 390, 640, 1200]) {
        const stage = { w, h: (w * 3) / 4 };
        const line = restSplit(s.marks, homeView(s.marks, stage, image), stage, image, 162) * w;
        expect(line, `${s.id} at ${w}`).toBeGreaterThanOrEqual(Math.min(162, w / 2) - 0.01);
        expect(w - line, `${s.id} at ${w}`).toBeGreaterThanOrEqual(Math.min(162, w / 2) - 0.01);
      }
  });

  it("rests in the middle when there is no label", () => {
    const stage = { w: 1000, h: 750 };
    expect(restSplit([], homeView([], stage, image), stage, image)).toBe(0.5);
  });
});

describe("where the text of a label goes", () => {
  const stage = { w: 390, h: 490 };
  const text = { w: 120, h: 24 };
  const area = { from: 100, to: 390, stage, ring: 23, blocked: [] };

  it("goes to the right of its ring when there is room", () => {
    expect(placeLabel({ x: 150, y: 200 }, text, area)).toEqual({ x: 179, y: 188, side: 0 });
  });

  it("stays on the side where it was while the text still fits there", () => {
    const p = { x: 235, y: 200 };
    const wide = { ...area, from: 60 };
    expect(placeLabel(p, text, wide)!.side).toBe(0);
    expect(placeLabel(p, text, wide, 1)!.side).toBe(1);
    expect(placeLabel(p, text, { ...wide, from: 120 }, 1)!.side).toBe(0);
  });

  it("goes to the left when the right side is too narrow", () => {
    expect(placeLabel({ x: 330, y: 200 }, text, area)!.x).toBe(330 - 23 - 6 - 120);
  });

  it("goes below, then above, when neither side has room", () => {
    const narrow = { ...area, from: 180 };
    const below = placeLabel({ x: 280, y: 200 }, text, narrow)!;
    expect(below.y).toBeGreaterThan(200 + 23);
    expect(below.x).toBeGreaterThanOrEqual(184);
    expect(below.x + text.w).toBeLessThanOrEqual(386);
    expect(placeLabel({ x: 280, y: 440 }, text, narrow)!.y).toBeLessThan(440 - 23);
  });

  it("stays clear of the buttons", () => {
    const zoom = { x: 334, y: 364, w: 44, h: 88 };
    const at = placeLabel({ x: 200, y: 400 }, { w: 130, h: 24 }, { ...area, blocked: [zoom] })!;
    const over = at.x < zoom.x + zoom.w && at.x + 130 > zoom.x && at.y < zoom.y + zoom.h && at.y + 24 > zoom.y;
    expect(over).toBe(false);
  });

  it("gives up when the photo's part is narrower than the text", () => {
    expect(placeLabel({ x: 340, y: 200 }, text, { ...area, from: 300 })).toBeNull();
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
