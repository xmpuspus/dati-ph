import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Scene, Story } from "../types";
import {
  byProvince,
  find,
  findStories,
  findTitles,
  hideScene,
  inVisayas,
  LONGEST_QUERY,
  nearby,
  VISAYAS_NAMES,
  type Entry,
} from "./atlas";
import { CITIES } from "./cities";

const read = <T>(file: string) => JSON.parse(readFileSync(`public/${file}`, "utf8")) as T;
const MAP = read<Entry[]>("atlas/index.json");
const STORIES = read<Story[]>("scenes/stories.json");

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

  it("leaves out City and City of when the words as typed find nothing", () => {
    expect(ids("Baler City")).toEqual(["baler-aurora"]);
    expect(ids("city of  dasmariñas")).toEqual(["dasmarinas-cavite"]);
    expect(ids("Dasmariñas City, Cavite")).toEqual(["dasmarinas-cavite"]);
    expect(ids("Cavite City")).toEqual(["cavite-city-cavite"]);
    // Aurora is a province, so "Aurora City" must not list its towns.
    expect(ids("Aurora City")).toEqual([]);
    for (const query of ["City of", "Atlantis City", "City of Atlantis"]) expect(ids(query)).toEqual([]);
  });

  it("reads Sta. and Sto. as Santa and Santo", () => {
    const all = [
      entry("santa-cruz-zambales", "Santa Cruz", "Zambales", 119.9, 15.7),
      entry("santo-domingo-ilocos-sur", "Santo Domingo", "Ilocos Sur", 120.4, 17.6),
    ];
    for (const query of ["Sta. Cruz", "sta cruz", "Sta.Cruz", "STA. CRUZ, Zambales"])
      expect(ids(query, all)).toEqual(["santa-cruz-zambales"]);
    expect(ids("Sto. Domingo", all)).toEqual(["santo-domingo-ilocos-sur"]);
    expect(ids("Costa", all)).toEqual([]);
  });

  it("finds a story by the start of the words in its name", () => {
    const stories = ["Manila Bay", "Davao City", "Dasmariñas and Imus"].map((name) => ({ id: name, name }));
    const names = (query: string) => findStories(stories, query).map((s) => s.name);
    expect(names("manila")).toEqual(["Manila Bay"]);
    expect(names("Imus City")).toEqual(["Dasmariñas and Imus"]);
    expect(names("davao city")).toEqual(["Davao City"]);
    for (const query of ["", " , ", "City of", "avao", "Atlantis"]) expect(names(query)).toEqual([]);
  });

  it("matches only from the start of a word, and lists each town once", () => {
    const also = ["Mandaluyong", "Mandaluyong City", "Candaba", "Anda"].map((name) => ({ name, province: "Pampanga" }));
    const all = [{ ...ALL[0]!, also }];
    expect(find(all, "Anda").map((h) => h.town?.name)).toEqual(["Anda"]);
    expect(find(all, "Manda").map((h) => h.town?.name)).toEqual(["Mandaluyong"]);
    expect(ids("marinas")).toEqual([]);
  });

  it("does not choke on odd or very long text", () => {
    for (const query of ["(", "\\", "[a-z]+", "constructor", "city of ".repeat(20_000), "sta. ".repeat(20_000)])
      expect(ids(query)).toEqual([]);
  });

  it("finds a story by its title, also while someone still types it", () => {
    for (const s of STORIES) {
      expect(findTitles(STORIES, s.title), s.title).toContain(s);
      expect(findTitles(STORIES, s.title.slice(0, 20)), s.title).toContain(s);
    }
    expect(findTitles(STORIES, "MANILA BAY had less land in 1984").map((s) => s.id)).toEqual(["manila"]);
    for (const query of ["", " , ", "City of", "Atlantis"]) expect(findTitles(STORIES, query)).toEqual([]);
  });

  /** Every town that a search of the real map lists, as "name, province". */
  const towns = (query: string) =>
    find(MAP, query).map(({ entry, town }) => `${(town ?? entry).name}, ${(town ?? entry).province}`);

  it("leaves out words that only describe a place, when the words as typed find nothing", () => {
    for (const query of ["Baguio, Philippines", "Baguio City, Pilipinas"])
      expect(towns(query), query).toContain("Baguio, Benguet");
    for (const query of ["Province of Isabela", "Isabela Province, Philippines"])
      expect(towns(query), query).toEqual(towns("Isabela"));
    expect(towns("Metro Manila, Philippines")).toEqual(towns("Metro Manila"));
    expect(towns("Mountain Province, Philippines")).toEqual(towns("Mountain Province"));
    expect(towns("Bongo Island, Philippines")).toEqual(towns("Bongo Island"));
    expect(towns("Bongo Island").length).toBeGreaterThan(0);
    const places = read<Place[]>("scenes/index.json");
    const names = (query: string) => findStories(places, query).map((p) => p.id);
    for (const query of ["Cebu, Philippines", "Metro Cebu", "Cebu Island", "Province of Cebu", "Cebu, Pilipinas"])
      expect(names(query), query).toEqual(["cebu"]);
    expect(names("Tacloban, Philippines")).toEqual(["tacloban"]);
    expect(names("Manila Bay, Philippines")).toEqual(["manila"]);
    expect(names("Island of Mactan")).toEqual(["cebu"]);
    // Only the first "Province of" goes, because the name of this province ends in "Province".
    expect(towns("Province of Mountain Province")).toEqual(towns("Mountain Province"));
    // The map has places in Metro Manila, so a story that fits only "Manila" must not stand above them.
    expect(findStories(places, "Metro Manila", towns("Metro Manila").length > 0)).toEqual([]);
    expect(findStories(places, "Davao, Philippines", true).map((p) => p.id)).toEqual(["davao"]);
    for (const query of ["Philippines", "Pilipinas", "Province of", "Metro, Philippines Atlantis"]) {
      expect(towns(query), query).toEqual([]);
      expect(names(query), query).toEqual([]);
    }
  });

  it("does not take a smaller town for the city with the same name", () => {
    for (const query of ["Talisay City", "Roxas City", "San Jose City", "San Juan City"])
      expect(towns(query), query).toEqual([]);
    for (const query of ["Santo Tomas City", "Sto. Tomas City", "Santa Rosa City", "City of Santa Rosa"])
      expect(towns(query), query).toEqual([]);
    expect(towns("Talisay City, Batangas")).toContain("Talisay, Batangas");
    expect(towns("Roxas City, Isabela")).toContain("Roxas, Isabela");
    expect(towns("Quezon")).toContain("Quezon, Isabela");
    // Samal City is an island in Davao del Norte. The map shows its east coast, without the town. Samal in Bataan is another place.
    expect(towns("Samal City")).toContain("East coast of Samal Island, Davao del Norte");
    expect(towns("Samal City")).not.toContain("Samal, Bataan");
  });

  it("lists no smaller town for any city, and still finds each city that the map has", () => {
    // The Philippines has 149 cities.
    expect(CITIES).toHaveLength(149);
    // "Roxas, south-west" and "Batac City" are the towns of Roxas and Batac.
    const key = (t: { name: string; province: string }) => `${t.name.replace(/,.*| City$/, "")}, ${t.province}`;
    const known = new Set(CITIES.map(key));
    const onMap = new Set(MAP.flatMap((e) => [e, ...(e.also ?? [])]).map(key));
    for (const city of CITIES)
      for (const query of [`${city.name} City`, `City of ${city.name}`]) {
        // Quezon City lists two places inside it, which the search has a test of its own for.
        if (city.name === "Quezon") continue;
        const found = find(MAP, query).map(({ entry, town }) => key(town ?? entry));
        for (const t of found) {
          // Each result has the whole name of the city in its own name, and not only in its province.
          expect(` ${t.split(", ")[0]!.replace(/-/g, " ")} `, `${query} lists ${t}`).toContain(` ${city.name} `);
          if (t.startsWith(`${city.name}, `)) expect(known, query).toContain(t);
        }
        if (onMap.has(key(city))) expect(found, query).toContain(key(city));
      }
  });

  it("does not take the name of a city for a part of another name, also without the word City", () => {
    expect(towns("Manila City")).toEqual([]);
    expect(findStories(read<Place[]>("scenes/index.json"), "Manila City").map((p) => p.id)).toEqual(["manila"]);
    // Without "City", the name of a province still lists its places.
    expect(towns("Manila")).toContain("Pateros, Metro Manila");
    for (const query of ["Bago", "Lipa", "Pasay", "Naga", "Danao"]) expect(towns(query), query).toEqual([]);
    expect(towns("Bagong Silangan")).toContain("Bagong Silangan, Metro Manila");
    expect(towns("Bagon")).toContain("Bagong Silangan, Metro Manila");
    expect(towns("Baguio")).toEqual(expect.arrayContaining(["Baguio, Benguet", "Baguio-Loakan Airport, Benguet"]));
  });

  it("finds the town when the visitor adds its province, for every name that a city elsewhere has", () => {
    // The rule of "Talisay City, Batangas" holds for each such town, so it holds for Quezon in Isabela too.
    for (const t of ["Talisay, Batangas", "Roxas, Isabela", "Quezon, Isabela", "Santo Tomas, Pampanga", "Santa Rosa, Nueva Ecija"]) {
      const [name, province] = t.split(", ");
      expect(towns(`${name} City, ${province}`), t).toContain(t);
      expect(towns(`${name} City`), t).not.toContain(t);
    }
  });

  it("does not take part of a longer name for a city", () => {
    const places = read<Place[]>("scenes/index.json");
    const names = (query: string) => findStories(places, query).map((p) => p.id);
    expect(names("San Jose City")).toEqual([]);
    expect(names("San Jose del Monte City")).toEqual(["lamesa"]);
    expect(names("Santa Rosa City")).toEqual(["calamba"]);
    expect(names("Imus City")).toEqual(["kawit", "dasmarinas"]);
    // Three letters in the middle of another name are not the city of Lipa or Pasay.
    for (const query of ["Lipa City", "Pasay City", "Bago City"]) expect(towns(query), query).toEqual([]);
  });

  it("answers a long pasted text at once", () => {
    const text = Array.from({ length: 5000 }, (_, i) => `word${i}`).join(" ");
    const start = performance.now();
    expect(find(MAP, text)).toEqual([]);
    expect(findStories(read<Place[]>("scenes/index.json"), text)).toEqual([]);
    expect(findTitles(STORIES, text)).toEqual([]);
    expect(inVisayas(text)).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
    expect(LONGEST_QUERY).toBeGreaterThan(Math.max(...STORIES.map((s) => s.title.length)));
  });
});

describe("the Visayas", () => {
  it("knows each Visayas province of the pipeline", () => {
    const code = readFileSync("../pipeline/atlas/common.py", "utf8");
    const provinces = /VISAYAS = \{([^}]*)\}/.exec(code)![1]!.match(/[A-Z][A-Za-z ]+/g)!;
    expect(provinces).toHaveLength(16);
    for (const name of provinces) expect(inVisayas(name), name).toBe(true);
  });

  it("knows its cities and well-known towns, with or without City or a province", () => {
    for (const query of ["Lapu-Lapu City", "ORMOC", "City of Bacolod", "Oslob, Cebu", "Carmen, Bohol", "Roxas City", "Toledo", "Bago"])
      expect(inVisayas(query), query).toBe(true);
  });

  const PLACES = read<Place[]>("scenes/index.json");
  const told = (query: string) => findStories(PLACES, query).map((p) => p.id);
  /** The only names of the Visayas that a story shows. */
  const SHOWN: Record<string, string> = {
    Cebu: "cebu",
    Mactan: "cebu",
    "Lapu-Lapu": "cebu",
    Mandaue: "cebu",
    "Talisay City": "cebu",
    Minglanilla: "cebu",
    Tacloban: "tacloban",
  };

  it("gets no wrong place from the real map or from the stories, for every name on the list", () => {
    expect(VISAYAS_NAMES.length).toBeGreaterThan(60);
    for (const name of VISAYAS_NAMES)
      for (const query of [name, `${name}, Philippines`, ...(name.endsWith("City") ? [] : [`${name} City`])]) {
        expect(inVisayas(query), query).toBe(true);
        expect(find(MAP, query), query).toEqual([]);
        expect(told(query), query).toEqual(SHOWN[name] ? [SHOWN[name]] : []);
        // "Talisay" without City is a town of Batangas too.
        if (!SHOWN[name]) expect(findTitles(STORIES, query), query).toEqual([]);
      }
  });

  it("finds a story when the visitor adds a word such as Metro, Province or Island", () => {
    for (const query of ["Metro Cebu", "Province of Cebu", "Cebu Province", "Cebu Island", "Mactan Island, Cebu, Philippines"])
      expect(told(query), query).toEqual(["cebu"]);
    expect(told("Tacloban City, Leyte, Philippines")).toEqual(["tacloban"]);
    for (const query of ["Philippines", "Metro", "Island", "Province of", "Metro Iloilo", "Leyte Island", "Province of Leyte"])
      expect(told(query), query).toEqual([]);
  });

  it("finds the story of each town that Cebu and Tacloban show, however someone writes its name", () => {
    for (const [name, id] of Object.entries(SHOWN))
      for (const query of [name, name.toUpperCase(), ...(name.endsWith("City") ? [] : [`${name} City`, `City of ${name}`, name.slice(0, -1)])])
        expect(told(query), query).toContain(id);
    for (const query of ["Lapu Lapu", "Mandaue City, Cebu", "Mactan, Cebu", "cebu city, cebu"]) expect(told(query), query).toEqual(["cebu"]);
    for (const query of ["Lapulapu", "LAPULAPU CITY", "Lapulapu, Cebu"]) {
      expect(told(query), query).toEqual(["cebu"]);
      expect(inVisayas(query), query).toBe(true);
    }
    expect(told("Tacloban City, Leyte")).toEqual(["tacloban"]);
  });

  it("does not take a province or a town elsewhere for one of these stories", () => {
    for (const query of ["Leyte", "Oslob, Cebu", "Ormoc, Leyte", "Danao City, Cebu", "Mandaue, Leyte", "Cebuano", "city", "Leyte City"])
      expect(told(query), query).not.toEqual(expect.arrayContaining([expect.stringMatching(/cebu|tacloban/)]));
  });

  it("does not claim a place elsewhere", () => {
    for (const query of ["", " ", "Atlantis", "Roxas, Isabela", "Naga City", "Cebuano", "San Carlos City", "Davao"])
      expect(inVisayas(query), query).toBe(false);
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

it("the map and the game hold the same photos, so both pick the same place of the day", () => {
  const map = (MAP as (Entry & { photo: string })[]).filter((e) => e.game).map((e) => `${e.game} ${e.photo} ${e.date}`);
  const game = read<Scene[]>("game/scenes.json").map((s) => `${s.id} ${s.photo} ${s.date}`);
  expect(map.sort()).toEqual(game.sort());
});

it("hides the scene of today's puzzle, and nothing else", () => {
  expect(hideScene(ALL, "g020").map((e) => e.id)).not.toContain("baler-aurora");
  expect(hideScene(ALL, "g020")).toHaveLength(3);
  expect(hideScene(ALL, "g999")).toHaveLength(4);
});
