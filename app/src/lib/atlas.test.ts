import { describe, expect, it } from "vitest";
import { byProvince, find, hideScene, nearby, type Entry } from "./atlas";

const entry = (id: string, name: string, province: string, lon: number, lat: number, game?: string): Entry => ({
  id,
  name,
  province,
  group: "Luzon",
  lon,
  lat,
  date: "1984-02-20",
  then: `/atlas/${id}/then.webp`,
  now: `/atlas/${id}/now.webp`,
  today: { date: "2026-03-03", satellite: "sentinel-2a" },
  ...(game ? { game } : {}),
});

const ALL = [
  entry("dasmarinas-cavite", "Dasmariñas", "Cavite", 120.94, 14.33),
  entry("baler-aurora", "Baler", "Aurora", 121.56, 15.76, "g020"),
  entry("cavite-city-cavite", "Cavite City", "Cavite", 120.9, 14.48, "g005"),
  entry("dingalan-aurora", "Dingalan", "Aurora", 121.39, 15.39),
];

const ids = (query: string, all = ALL) => find(all, query).map((h) => h.entry.id);

describe("search", () => {
  it("ignores accents and letter case", () => {
    expect(ids("dasmarinas")).toEqual(["dasmarinas-cavite"]);
    expect(ids("DASMARIÑAS")).toEqual(["dasmarinas-cavite"]);
  });

  it("finds a place by the name that the page prints", () => {
    expect(ids("Baler, Aurora")).toEqual(["baler-aurora"]);
    expect(ids("cavite city,cavite")).toEqual(["cavite-city-cavite"]);
    expect(ids(" , ")).toEqual([]);
  });

  it("finds every place of a province, with town names first", () => {
    expect(ids("cavite")).toEqual(["cavite-city-cavite", "dasmarinas-cavite"]);
    expect(ids("aurora baler")).toEqual(["baler-aurora"]);
  });

  it("finds a town that only a neighbour's picture shows, after the places of its own", () => {
    const [dasma, ...rest] = ALL;
    const imus = { name: "Imus", province: "Cavite" };
    const all = [{ ...dasma!, also: [imus, { name: "Baler Heights", province: "Cavite" }] }, ...rest];
    expect(find(all, "imus")).toEqual([{ entry: all[0], town: imus }]);
    expect(ids("baler", all)).toEqual(["baler-aurora", "dasmarinas-cavite"]);
    // The name of a province must not list every town that its pictures show.
    expect(ids("cavite", all)).toEqual(["cavite-city-cavite", "dasmarinas-cavite"]);
  });

  it("returns an empty list for a place that the atlas does not have", () => {
    expect(find(ALL, "atlantis")).toEqual([]);
    expect(find(ALL, "   ")).toEqual([]);
  });
});

describe("lists", () => {
  it("groups by province in alphabetical order", () => {
    expect(byProvince(ALL).map(([p, e]) => [p, e.map((x) => x.name)])).toEqual([
      ["Aurora", ["Baler", "Dingalan"]],
      ["Cavite", ["Cavite City", "Dasmariñas"]],
    ]);
  });

  it("names the nearest places, how far and which way", () => {
    const [first] = nearby(ALL[1]!, ALL, 1);
    expect(first!.entry.id).toBe("dingalan-aurora");
    expect(Math.round(first!.km)).toBe(45);
    expect(first!.way).toBe("southwest");
  });
});

it("hides the scene of today's puzzle, and nothing else", () => {
  expect(hideScene(ALL, "g020").map((e) => e.id)).not.toContain("baler-aurora");
  expect(hideScene(ALL, "g020")).toHaveLength(3);
  expect(hideScene(ALL, "g999")).toHaveLength(4);
});
