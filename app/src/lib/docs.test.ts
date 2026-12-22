import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place } from "../types";
import { longDate } from "./dates";

const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
const readme = readFileSync("../README.md", "utf8");
const method = readFileSync("../docs/methodology.md", "utf8");
const percent = (n: number) => `${Math.round(n * 100)}%`;

it("the method text gives the real count and offset of the game photos", () => {
  const scenes = JSON.parse(readFileSync("../data/game/scenes.json", "utf8")) as { offset_m: number; blocks: number }[];
  const worst = Math.max(...scenes.map((s) => s.offset_m));
  expect(method).toContain(`All ${scenes.length} photos pass, and the largest offset is ${worst} m.`);
  expect(Math.min(...scenes.map((s) => s.blocks))).toBeGreaterThanOrEqual(3);
});

describe("the README repeats the measured numbers", () => {
  it.each(places.map((p) => ({ name: p.name, p })))("$name", ({ name, p }) => {
    const c = p.check_2001!;
    expect(readme).toContain(`| ${name} | ${c.median_m} m | ${c.patches} | ${percent(c.near_share)} |`);
    expect(readme).toContain(`| ${name} | ${longDate(p.stops[0]!.date)} |`);
  });

  it("gives the range in its heading and the checked area in the method", () => {
    const gaps = places.map((p) => p.check_2001!.median_m);
    expect(readme).toContain(`about ${Math.min(...gaps)} to ${Math.max(...gaps)} metres`);
    const near = [...places].sort((a, b) => a.check_2001!.near_share - b.check_2001!.near_share);
    const [low, high] = [near[0]!, near[near.length - 1]!];
    expect(method).toContain(
      `from ${percent(low.check_2001!.near_share)} at ${low.name} to ${percent(high.check_2001!.near_share)} at ${high.name}`,
    );
  });
});
