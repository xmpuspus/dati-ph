import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import type { Entry } from "./atlas";
import { placesPage } from "./gallery";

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

it("the README gives the real number of places on the map and the years of their photos", () => {
  const list = JSON.parse(readFileSync("public/atlas/index.json", "utf8")) as Entry[];
  expect(readme).toContain(`Find your town among ${list.length} places`);
  const years = [...list.map((e) => e.date), ...places.map((p) => p.stops[0]!.date)].map((d) => d.slice(0, 4)).sort();
  expect(readme).toContain(`Between ${years[0]} and ${years.at(-1)}, US spy satellites`);
  expect(readme).toContain(`| ${years[0]} to ${years.at(-1)} | [US Geological Survey]`);
});

it("the gallery page is equal to the data of the site", async () => {
  const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];
  // After a change to a place or a story, "pnpm test -u" writes the page again.
  await expect(placesPage(places, stories)).toMatchFileSnapshot("../../../docs/places.md");
});

describe("the README repeats the measured numbers", () => {
  it("counts the places with a story", () => {
    expect(readme).toContain(`[All ${places.length} places with a story](docs/places.md)`);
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
