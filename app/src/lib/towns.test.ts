import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import { alsoShown, find, findStories, findTitles, inVisayas, nearestPictures, type Entry, type TownRow } from "./atlas";
import { CITIES } from "./cities";
import { STORY_TOWNS } from "./storytowns";

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const MAP = read<Entry[]>("public/atlas/index.json");
const PLACES = read<Place[]>("public/scenes/index.json");
const STORIES = read<Story[]>("public/scenes/stories.json");
const TOWNS = read<TownRow[]>("public/atlas/towns.json");
type SourceRow = [string, string, string, number, number];
const SOURCE = read<{ places: SourceRow[] }>("../data/places.json")
  .places.filter((r) => r[2] === "town")
  .map(([name, province, , lat, lon]) => [name, province.replace(/.* District$/, "Metro Manila"), lat, lon] as TownRow);

it("towns.json holds every town of the source", () => {
  expect(TOWNS).toEqual(SOURCE);
});

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ city$/, "");
/** The source names a town with or without "City". */
const rowsNamed = (name: string) => TOWNS.filter((t) => plain(t[0]) === plain(name));

function inside(place: Place, lat: number, lon: number) {
  let odd = false;
  place.corners.forEach(([x1, y1], i) => {
    const [x2, y2] = place.corners.at(i - 1)!;
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) odd = !odd;
  });
  return odd;
}

describe("the towns of the stories", () => {
  /** Muntinlupa has the wrong province in the source. Mactan is an island and Quezon City reaches into La Mesa. */
  const WRONG = ["Muntinlupa", "Tunasan"];
  const NOT_A_CENTRE = ["Mactan", "Quezon City"];

  it("lists towns for every story", () => {
    expect(Object.keys(STORY_TOWNS).sort()).toEqual(PLACES.map((p) => p.id).sort());
  });

  it("lists no town whose centre is outside the picture", () => {
    for (const place of PLACES)
      for (const town of STORY_TOWNS[place.id]!) {
        if (NOT_A_CENTRE.includes(town.name)) continue;
        const rows = rowsNamed(town.name).filter((r) => WRONG.includes(town.name) || r[1] === town.province);
        expect(rows.some((r) => inside(place, r[2], r[3])), `${town.name} in ${place.id}`).toBe(true);
      }
  });

  it("lists every city whose centre is in the picture", () => {
    for (const city of CITIES)
      for (const row of rowsNamed(city.name).filter((r) => r[1] === city.province))
        for (const place of PLACES.filter((p) => inside(p, row[2], row[3])))
          expect(STORY_TOWNS[place.id]!.map((t) => plain(t.name)), place.id).toContain(plain(city.name));
  });
});

const told = (query: string) => findStories(PLACES, query, find(MAP, query).length > 0);
const answered = (query: string) => find(MAP, query).length + told(query).length + findTitles(STORIES, query).length > 0;

const VISAYAS = new Set(
  /VISAYAS = \{([^}]*)\}/.exec(readFileSync("../pipeline/atlas/common.py", "utf8"))![1]!.match(/[A-Z][A-Za-z ]+/g),
);

it("answers each of the 149 cities, and only a city of the Visayas with the reason of the Visayas", () => {
  const wrong: string[] = [];
  for (const city of CITIES)
    for (const query of [city.name, `${city.name} City`]) {
      if (answered(query)) continue;
      const near = inVisayas(query) ? "visayas" : nearestPictures(query, TOWNS, MAP, PLACES);
      const elsewhere = CITIES.some((c) => c.name === city.name && !VISAYAS.has(c.province));
      if (!near || (near === "visayas" && elsewhere)) wrong.push(query);
    }
  expect(wrong).toEqual([]);
});

describe("a town without a picture", () => {
  const near = (query: string) => nearestPictures(query, TOWNS, MAP, PLACES);

  it("gets the nearest pictures with distance and direction", () => {
    const found = near("Lipa City");
    if (!found || found === "visayas") throw new Error("no answer");
    expect(found.map((t) => t.name)).toEqual(["Lipa"]);
    const [first, ...rest] = found[0]!.near;
    expect(first!.name).toBe("Balete");
    expect(Math.round(first!.km)).toBe(17);
    expect(first!.way).toBe("northwest");
    expect(rest).toHaveLength(2);
  });

  it("asks for the whole name, and takes the province into account", () => {
    expect(near("Lip")).toBeNull();
    expect(near("Atlantis")).toBeNull();
    expect(near("constructor")).toBeNull();
    const found = near("Carmen, Davao del Norte");
    if (!found || found === "visayas") throw new Error("no answer");
    expect(found.map((t) => t.province)).toEqual(["Davao del Norte"]);
    expect(near("Carmen, Bohol")).toBe("visayas");
  });

  it("finds a city that the source calls City of", () => {
    const found = near("Isabela City");
    if (!found || found === "visayas") throw new Error("no answer");
    expect(found.map((t) => `${t.name}, ${t.province}`)).toEqual(["Isabela, Basilan"]);
  });

  it("leaves out the words that only describe a place, as the other searches do", () => {
    for (const query of ["Lipa City, Batangas Province", "Province of Lipa", "Lipa, Batangas, Philippines"]) {
      const found = near(query);
      if (!found || found === "visayas") throw new Error(`no answer for ${query}`);
      expect(found.map((t) => t.name), query).toEqual(["Lipa"]);
    }
  });

  it("gives one block for each name and province", () => {
    const rows: TownRow[] = [
      ["Lipa", "Batangas", 13.94, 121.16],
      ["Lipa City", "Batangas", 13.95, 121.17],
    ];
    const found = nearestPictures("Lipa", rows, MAP, PLACES);
    if (!found || found === "visayas") throw new Error("no answer");
    expect(found).toHaveLength(1);
  });

  it("knows other spellings of a city", () => {
    for (const query of ["Legazpi", "Baliwag", "Trece Martires", "Valencia City", "San Carlos City"])
      expect(near(query), query).not.toBeNull();
  });
});

describe("Quezon City", () => {
  it("shows the pictures of its north, also as QC", () => {
    for (const query of ["Quezon City", "QC", "City of Quezon"]) {
      expect(find(MAP, query).map((h) => h.entry.name), query).toEqual(["Bagong Silangan", "Commonwealth"]);
      expect(told(query).map((p) => p.id), query).toEqual(["lamesa"]);
    }
  });
});

describe("the other towns of a picture", () => {
  it("names each town once, without the place itself", () => {
    const entry = {
      name: "San Juan",
      also: ["Antipolo", "San Juan", "Mandaluyong", "Mandaluyong City", "Cainta"].map((name) => ({ name, province: "Rizal" })),
    };
    expect(alsoShown(entry)).toBe("Antipolo, Mandaluyong and Cainta");
    expect(alsoShown({ name: "A", also: [{ name: "B", province: "C" }] })).toBe("B");
    expect(alsoShown({ name: "A" })).toBe("");
  });
});
