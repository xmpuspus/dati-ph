import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import { leftStops, pageOf, pairQuery, readPair, year, yearsQuery } from "./address";

const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];
const both = (id: string) => [places.find((p) => p.id === id)!, stories.find((s) => s.id === id)!] as const;

describe("which page an address asks for", () => {
  it.each([
    ["/", "story", ""],
    ["", "story", ""],
    ["/manila", "story", "manila"],
    ["/manila/", "story", "manila"],
    ["/constructor", "story", "constructor"],
    ["/map", "map", ""],
    ["/map/", "map", ""],
    ["/map/baler-aurora", "map", "baler-aurora"],
    ["/saan-ito", "saan-ito", ""],
    ["/about", "about", ""],
    ["/stories", "stories", ""],
    ["/embed/manila", "embed", "manila"],
    ["/embed/map/baler-aurora", "embed-map", "baler-aurora"],
  ])("%s", (path, kind, id) => {
    expect(pageOf(path)).toEqual({ kind, id });
  });

  it.each([
    ...["/manila/extra", "/map/a/b", "/about/x", "/saan-ito/7", "//manila"],
    ...["/stories/x", "/embed", "/embed/", "/embed/a/b", "/embed/map", "/embed/map/", "/embed/map//", "/embed/map/a/b"],
  ])("%s does not exist", (path) => {
    expect(pageOf(path).kind).toBe("missing");
  });
});

describe("the years in the address of a story", () => {
  const years = (query: string, id = "manila") => {
    const { left, right } = readPair(query, ...both(id));
    return `${year(left)} ${year(right)}`;
  };

  it("opens the pair that the address names", () => {
    expect(years("?from=1984&to=1995")).toBe("1984 1995");
    expect(years("?to=1995")).toBe("1984 1995");
    expect(years("?from=1979&to=1990", "taal")).toBe("1979 1990");
  });

  it.each(["", "?", "?from=abc&to=9999", "?from=1984&to=9999", "?to=", "?from=1995&to=1984", "?to=1984", "?from=%E0%A4%A"])(
    "opens the usual pair for %j",
    (query) => {
      expect(years(query)).toBe("1984 2026");
    },
  );

  it("does not put a picture on the left that the page cannot choose there", () => {
    expect(years("?from=1995&to=2026")).toBe("1984 2026");
    expect(years("?from=1990&to=1990", "taal")).toBe("1990 2026");
  });

  it("writes both years for a link that leaves the site, also for the usual pair", () => {
    for (const story of stories) {
      const [place] = both(story.id);
      const pair = readPair("", place, story);
      expect(yearsQuery(pair)).toBe(`?from=${year(pair.left)}&to=${year(pair.right)}`);
      expect(readPair(yearsQuery(pair), place, story)).toEqual(pair);
    }
  });

  it("writes every pair of every story so that the address opens it again, and leaves out the usual one", () => {
    for (const story of stories) {
      const [place] = both(story.id);
      expect(pairQuery(readPair("", place, story), place, story)).toBe("");
      for (const left of leftStops(place, story))
        for (const right of place.stops.slice(place.stops.indexOf(left) + 1))
          expect(readPair(pairQuery({ left, right }, place, story), place, story)).toEqual({ left, right });
    }
  });
});
