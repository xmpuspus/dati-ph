import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import type { Entry } from "./atlas";
import { startsWithLandsat } from "./captions";
import { longDate } from "./dates";
import { placesPage } from "./gallery";
import { dayDate } from "./game";

const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
const readme = readFileSync("../README.md", "utf8");
const method = readFileSync("../docs/methodology.md", "utf8");
const percent = (n: number) => `${Math.round(n * 100)}%`;

const scenes = JSON.parse(readFileSync("../data/game/scenes.json", "utf8")) as { offset_m: number; blocks: number }[];

it("the method text gives the real count and offset of the game photos", () => {
  const worst = Math.max(...scenes.map((s) => s.offset_m));
  expect(method).toContain(`All ${scenes.length} photos pass, and the largest offset is ${worst} m.`);
  expect(Math.min(...scenes.map((s) => s.blocks))).toBeGreaterThanOrEqual(3);
  expect(method).toContain(`the daily game uses ${scenes.length} of the map places`);
  const picks = readFileSync("../pipeline/game/picks.tsv", "utf8").trim().split("\n").length;
  expect(method).toContain(`The first ${picks} photos of the game come from`);
  expect(method).toContain(`The other ${scenes.length - picks} come from the [map]`);
});

it("the README and the method text give the day when the game shows its first photo again", () => {
  const again = longDate(dayDate(scenes.length + 1));
  expect(readme).toContain(`The game has ${scenes.length} photos, so it starts again on ${again}.`);
  expect(method).toContain(`The game starts again on ${again}`);
});

it("the README gives the real number of places on the map and the years of their photos", () => {
  const list = JSON.parse(readFileSync("public/atlas/index.json", "utf8")) as Entry[];
  expect(readme).toContain(`Find your town among ${list.length} places`);
  const spy = places.map((p) => p.stops[0]!).filter((s) => s.source === "spy");
  const years = [...list, ...spy].map((s) => s.date.slice(0, 4)).sort();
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
    const landsat = places.filter(startsWithLandsat);
    expect(readme).toContain(`${places.length - landsat.length} of them start with a spy photo.`);
    expect(landsat.map((p) => p.stops[0]!.date.slice(0, 4))).toEqual(["1973", "1973"]);
    expect(readme).toContain("Cebu and Tacloban start with a Landsat picture from 1973");
  });

  it("says which program makes the 1973 pictures", () => {
    for (const text of [readme, method]) expect(text).toContain("old_landsat.py");
  });

  it("gives the ground that each story shows", () => {
    const size = (p: Place) => [p.width, p.height].map((px) => ((px * p.pixel_m) / 1000).toFixed(1)).join(" by ");
    const wide = places.filter((p) => size(p) !== "18.4 by 13.8");
    expect(wide.map((p) => [p.id, size(p)])).toEqual([["cebu", "36.8 by 27.6"]]);
    expect(method).toContain("covers 18.4 by 13.8 km");
    expect(method).toContain("covers 36.8 by 27.6 km");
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
