import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import {
  alsoShown,
  find,
  findStories,
  findTitles,
  inVisayas,
  nearestPictures,
  otherName,
  storyTown,
  type Entry,
  type TownRow,
} from "./atlas";
import { CITIES } from "./cities";
import { STORY_TOWNS } from "./storytowns";

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const MAP = read<Entry[]>("public/atlas/index.json");
const PLACES = read<Place[]>("public/scenes/index.json");
const STORIES = read<Story[]>("public/scenes/stories.json");
const TOWNS = read<TownRow[]>("public/atlas/towns.json");
type SourceRow = [string, string, string, number, number];
const { places: ROWS, old_names: OLD } = read<{ places: SourceRow[]; old_names: [string, string, string][] }>(
  "../data/places.json",
);
const SOURCE = ROWS.filter((r) => r[2] !== "landmark").map(([name, from, , lat, lon]): TownRow => {
  const province = from.replace(/.* District$/, "Metro Manila");
  const old = OLD.filter((o) => o[1] === name && o[2] === from).map((o) => o[0]);
  return old.length ? [name, province, lat, lon, old] : [name, province, lat, lon];
});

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

  it("lists every town whose centre is in the picture", () => {
    // "Parañaque" is in the list, and the source has it as "Paranaque City". "Poblacion" is a word for the centre of any town.
    const other = ["Paranaque City", "Poblacion"];
    for (const [name, , kind, lat, lon] of ROWS)
      if (kind === "town" && !other.includes(name))
        for (const place of PLACES.filter((p) => inside(p, lat, lon)))
          expect(STORY_TOWNS[place.id]!.map((t) => plain(t.name)), `${name} in ${place.id}`).toContain(plain(name));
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

  it("keeps the word City where a province has the same name", () => {
    const found = near("Isabela City");
    if (!found || found === "visayas") throw new Error("no answer");
    // The map shows many towns of the province of Isabela, so "Isabela is not on the map" would be wrong.
    expect(found.map((t) => `${t.name}, ${t.province}`)).toEqual(["Isabela City, Basilan"]);
    // Quezon in Bukidnon is a town, and it has the name of a province too.
    expect(near("Quezon, Bukidnon")).toEqual([expect.objectContaining({ name: "Quezon", province: "Bukidnon" })]);
  });

  it("knows the towns that the source does not mark as the seat of a town", () => {
    for (const query of ["Puerto Galera", "Lucban", "Lopez, Quezon", "Echague", "Palanan", "Sariaya", "Upi"])
      expect(near(query), query).toEqual([expect.objectContaining({ near: expect.any(Array) })]);
    for (const query of ["Basey", "Hilongos", "Cordova", "Carles"]) expect(near(query), query).toBe("visayas");
  });

  it("reads the short and the long form of an official name", () => {
    for (const [typed, name] of [
      ["Gen. Mariano Alvarez", "General Mariano Alvarez"],
      ["GMA, Cavite", "General Mariano Alvarez"],
      ["Sen. Ninoy Aquino", "Senator Ninoy Aquino"],
      ["Science City of Muñoz", "Muñoz"],
      ["Mataas na Kahoy", "Mataasnakahoy"],
    ] as const)
      expect(near(typed), typed).toEqual([expect.objectContaining({ name })]);
    expect(near("Island Garden City of Samal, Davao del Norte")).not.toBeNull();
    expect(near("Pres. Carlos P. Garcia")).toBe("visayas");
  });

  it("gives the picture that covers a town, also when the list of that picture does not have it", () => {
    const first = (query: string) => {
      const found = near(query);
      if (!found || found === "visayas") throw new Error(`no answer for ${query}`);
      return { shown: found[0]!.shown, names: found[0]!.near.map((p) => p.name) };
    };
    expect(first("GMA")).toEqual({ shown: true, names: ["Dasmariñas and Imus"] });
    expect(first("Laguindingan")).toEqual({ shown: true, names: ["Alubijid"] });
    expect(first("Santa Cruz, Metro Manila")).toEqual({ shown: true, names: ["Manila Bay"] });
    expect(first("Lipa")).toMatchObject({ shown: false, names: { length: 3 } });
    // Its centre is 200 m from the edge of the picture of Caba, so nobody would see the town there.
    expect(first("Aringay").shown).toBe(false);
  });

  it("finds a town by its old name, and only if that name went to one town", () => {
    expect(otherName("Montalban", TOWNS)).toEqual({ was: "Montalban", name: "Rodriguez", province: "Rizal" });
    expect(otherName("montalban, rizal", TOWNS)?.name).toBe("Rodriguez");
    expect(otherName("Rodriguez", TOWNS)).toBeNull();
    expect(otherName("Montal", TOWNS)).toBeNull();
    // Two towns had this name, so only the province tells which one.
    expect(OLD.filter((o) => o[0] === "Don Mariano Marcos")).toHaveLength(2);
    expect(otherName("Don Mariano Marcos", TOWNS)).toBeNull();
    expect(otherName("Don Mariano Marcos, Zamboanga del Sur", TOWNS)?.name).toBe("Sominot");
    const found = near("Maganoy");
    if (!found || found === "visayas") throw new Error("no answer");
    expect(found.map((t) => t.name)).toEqual(["Shariff Aguak"]);
    expect(near("Jetafe")).toBe("visayas");
  });

  it("has a town of today for each old name", () => {
    for (const [was, name, province] of OLD)
      expect(ROWS.filter((r) => r[0] === name && r[1] === province), `${was} is ${name}`).toHaveLength(1);
  });

  it("finds each renamed place of the map by its old name too", () => {
    for (const [was, name] of [
      ["Montalban", "Rodriguez"],
      ["Espiritu", "Banna"],
      ["Potia", "Alfonso Lista"],
      ["Dinaig", "Datu Odin Sinsuat"],
      ["Dinalongan", "Dinalungan"],
    ] as const) {
      expect(find(MAP, was), was).toEqual([]);
      const now = otherName(was, TOWNS)!;
      expect(find(MAP, `${now.name}, ${now.province}`)[0]!.entry.name, was).toBe(name);
    }
    expect(find(MAP, "Brookes Point").map((h) => h.entry.name)).toEqual(["Brooke's Point"]);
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

describe("a story with the name of another place", () => {
  const story = (id: string) => PLACES.find((p) => p.id === id)!;

  it("tells which town the visitor asked for", () => {
    expect(storyTown(story("navotas"), "Caloocan")).toBe("Caloocan");
    expect(storyTown(story("navotas"), "caloocan city")).toBe("Caloocan");
    expect(storyTown(story("manila"), "Makati")).toBe("Makati");
    expect(storyTown(story("navotas"), "Navotas")).toBeUndefined();
    expect(storyTown(story("manila"), "Baler")).toBeUndefined();
  });
});

it("lists every place of Luzon and of Mindanao", () => {
  for (const group of ["Luzon", "Mindanao"]) {
    const all = MAP.filter((e) => e.group === group).map((e) => e.id);
    expect(find(MAP, group).map((h) => h.entry.id).sort(), group).toEqual(all.sort());
    expect(find(MAP, group.toLowerCase())).toHaveLength(all.length);
  }
  expect(find(MAP, "Luz")).toEqual([]);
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
