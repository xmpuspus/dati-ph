import { describe, expect, it } from "vitest";
import { clampPan, coverScale, toStage, zoomAt } from "./view";

const image = { w: 1840, h: 1380 };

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
