import { CITIES } from "./cities";
import { bearing, distanceKm, type Spot } from "./game";
import { STORY_TOWNS } from "./storytowns";

export type Town = { name: string; province: string };

/** One place on the map page: an old photo and a recent picture of the same 12 by 9 km. */
export type Entry = Spot & {
  id: string;
  name: string;
  province: string;
  /** Other towns that the picture shows. */
  also?: Town[];
  group: "Luzon" | "Visayas" | "Mindanao";
  date: string;
  then: string;
  now: string;
  today: { date: string; satellite: string };
  /** The scene of the daily game that uses this photo. */
  game?: string;
};

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    // Few people type the mark in "Brooke's Point".
    .replace(/['\u2019]/g, "")
    .toLowerCase()
    .trim();

/** A search result. `town` is set when the picture of a neighbour shows the town. */
export type Hit = { entry: Entry; town?: Town };

const split = (s: string) => [...new Set(fold(s).split(/[\s,-]+/).filter(Boolean))];

/** No name or title is as long as this. A longer text only slows the page down. */
export const LONGEST_QUERY = 100;

const spell = (query: string) =>
  fold(query.slice(0, LONGEST_QUERY))
    .replace(/\bqc\b/g, "quezon city")
    .replace(/\bsta\b\.?/g, "santa ")
    .replace(/\bsto\b\.?/g, "santo ")
    // "Gen. Mariano Alvarez" and "Pres. Roxas". Someone who types "Pres" and stops can want Presentacion.
    .replace(/\bgen\b\.?(?=\s*\S)/g, "general ")
    .replace(/\bpres\b\.?(?=\s*\S)/g, "president ")
    .replace(/\bsen\b\.?(?=\s*\S)/g, "senator ")
    .replace(/\b(science|island garden) city of\b/g, " ")
    .replace(/\blapulapu\b/g, "lapu-lapu");

/** `city` is set when the visitor typed "City". `whole` is set when the name is complete, so that a part of a word does not fit. */
type Ask = { words: string[]; city: boolean; whole: boolean };

/** Reads the name of a place. It takes "City" and "City of" out, because most names here do not have them. */
function readName(query: string): Ask {
  const typed = spell(query);
  const name = split(typed.replace(/\bcity(\s+of)?\b/g, " "));
  const city = name.length > 0 && /\bcity\b/.test(typed);
  const words = city ? name : split(typed);
  return { words, city, whole: city || CITY_NAMES.has(words.join(" ")) || inVisayas(query) };
}

const CITY_NAMES = new Set(CITIES.map((c) => fold(c.name)));
const CITY_PLACES = new Set(CITIES.map((c) => fold(`${c.name}, ${c.province}`)));

/** Tells whether a town only shares its name with a city in another province. */
function isNamesake({ name, province }: Town): boolean {
  const plain = fold(name).replace(/,.*| city$/, "");
  return CITY_NAMES.has(plain) && !CITY_PLACES.has(`${plain}, ${fold(province)}`);
}

/** Prepares a name for a search. San Jose City is not the city of San Jose del Monte, so the longer name goes. */
function read(name: string, { words, city }: Ask): string {
  const asked = words.join(" ");
  if (!city || !CITY_NAMES.has(asked)) return fold(name);
  const longer = [...CITY_NAMES].filter((c) => c.startsWith(`${asked} `));
  return longer.reduce((text, c) => text.replaceAll(c, " "), fold(name));
}

const COUNTRY = /\b(philippines|pilipinas)\b/g;
/** Words around the name of a town, as in "Province of Cebu", "Metro Cebu" and "Mactan Island, Cebu". */
const BEFORE = /^\s*((province|island)\s+of|metro)\b/;
const AFTER = /\b(province|island)(?=\s*(,|$))/g;

/**
 * Searches for the words as typed. Only when they find nothing, it leaves out the country,
 * and then the words that only describe a place. So "Metro Manila" and "Bongo Island" stay whole.
 * With `keep`, the describing words always stay.
 */
function loosen<T>(query: string, search: (query: string) => T[], keep = false): T[] {
  const typed = spell(query);
  const local = typed.replace(COUNTRY, " ");
  const name = local.replace(BEFORE, " ");
  for (const words of keep ? [typed, local] : [typed, local, name, name.replace(AFTER, " ")]) {
    const found = search(words);
    if (found.length) return found;
  }
  return [];
}

/** Finds places by town or province. A match on the town comes first, then towns that a neighbour's picture shows. */
export const find = (entries: Entry[], query: string): Hit[] => loosen(query, (words) => findExact(entries, words));

function findExact(entries: Entry[], query: string): Hit[] {
  const ask = readName(query);
  const { words, city, whole } = ask;
  if (!words.length) return [];
  const island = entries.filter((e) => fold(e.group) === words.join(" "));
  if (island.length) return island.sort((a, b) => a.name.localeCompare(b.name)).map((entry) => ({ entry }));
  // Only the start of a word fits, so that "Anda" does not list Candaba.
  const has = (text: string, word: string) =>
    split(read(text, ask)).some((h) => (whole ? h === word : h.startsWith(word)));
  // "Talisay City" is not the town in Batangas, but "Talisay City, Batangas" is.
  const otherCity = (t: Town) => city && isNamesake(t) && !words.some((w) => has(t.province, w));
  const matches = (t: Town) => words.every((w) => has(`${t.name} ${t.province}`, w)) && !otherCity(t);
  const inName = (t: Town) => words.every((w) => has(t.name, w));
  const partInName = (t: Town) => words.some((w) => has(t.name, w));
  const own = entries
    // "Cotabato City" asks for a town, so it must not list the whole province.
    .filter((e) => matches(e) && (!city || partInName(e)))
    .sort((a, b) => Number(inName(b)) - Number(inName(a)) || a.name.localeCompare(b.name));
  const shown = entries
    .flatMap((entry) => (entry.also ?? []).map((town) => ({ entry, town })))
    .filter(({ town }) => matches(town) && partInName(town))
    .sort((a, b) => a.town.name.localeCompare(b.town.name));
  // A town is listed once, also when two pictures show it or the source spells it twice.
  const listed = new Set(own.map(townKey));
  const once = shown.filter(({ town }) => !listed.has(townKey(town)) && listed.add(townKey(town)));
  // The map has no place that is called Quezon City, but it has two places inside it.
  const part =
    city && words.join(" ") === "quezon"
      ? entries.filter((e) => e.province === "Metro Manila" && QUEZON_CITY.includes(e.name))
      : [];
  return [...[...part, ...own].map((entry) => ({ entry })), ...once];
}

const QUEZON_CITY = ["Bagong Silangan", "Commonwealth"];
/** The source writes a city as "Lipa", "Lipa City" or "City of Isabela". */
const bare = (name: string) => name.replace(/^City of | City$/gi, "");
const townKey = ({ name, province }: Town) => fold(`${bare(name)}, ${province}`);

/** Checks a text word by word. Someone who still types has the start of a word. */
function fits(text: string, { words, whole }: Pick<Ask, "words" | "whole">): boolean {
  const has = split(text);
  return words.length > 0 && words.every((w) => has.some((h) => (whole ? h === w : h.startsWith(w))));
}

/** Finds stories by the name of their place, or by a town that their picture shows. The province alone does not count. */
export const findStories = <T extends { id: string; name: string }>(places: T[], query: string, onMap = false): T[] =>
  loosen(query, (words) => findNamed(places, words), onMap);

/** The town that a visitor asked for, when a story shows it and has another name. */
export const storyTown = (place: { id: string; name: string }, query: string): string | undefined =>
  loosen(query, (words) => {
    const ask = readName(words);
    if (fits(read(place.name, ask), ask)) return [undefined];
    return (STORY_TOWNS[place.id] ?? []).filter(asksFor(ask)).map((t) => t.name);
  })[0];

function findNamed<T extends { id: string; name: string }>(places: T[], query: string): T[] {
  const ask = readName(query);
  return places.filter((p) => fits(read(p.name, ask), ask) || STORY_TOWNS[p.id]?.some(asksFor(ask)));
}

function asksFor(ask: Ask): (town: Town) => boolean {
  const { words, city } = ask;
  return (town) => {
    const name = read(town.name, ask);
    const inName = (w: string) => fits(name, { ...ask, words: [w] });
    const inProvince = (w: string) => fits(town.province, { ...ask, words: [w] });
    // "Santa Cruz" does not ask for Pulong Santa Cruz, so one word must start the name.
    const first = split(name)[0] ?? "";
    return (
      fits(`${name} ${town.province}`, ask) &&
      words.some((w) => first.startsWith(w)) &&
      (words.every(inName) || !words.every(inProvince)) &&
      !(city && isNamesake(town) && !words.some(inProvince))
    );
  };
}

/** Finds stories by their title. A title is a sentence, so "city" is one of its words. */
export function findTitles<T extends { title: string }>(stories: T[], query: string): T[] {
  const words = split(spell(query));
  // "Bago" is not a part of "Bagong". Only a last word after other words can be half typed.
  const whole = inVisayas(query) ? words.slice(0, Math.max(1, words.length - 1)) : [];
  return stories.filter(
    ({ title }) => fits(title, { words, whole: false }) && (!whole.length || fits(title, { words: whole, whole: true })),
  );
}

/** The same list as VISAYAS in pipeline/atlas/common.py. */
const VISAYAS_PROVINCES = [
  ...["Aklan", "Antique", "Biliran", "Bohol", "Capiz", "Cebu", "Eastern Samar", "Guimaras", "Iloilo", "Leyte"],
  ...["Negros Occidental", "Negros Oriental", "Northern Samar", "Samar", "Siquijor", "Southern Leyte"],
];

/** Cities and well-known towns. A name that a town outside the Visayas also has needs its "City", or is not here. */
const VISAYAS_TOWNS = [
  ...["Visayas", "Panay", "Negros", "Bacolod", "Bago", "Bais", "Bayawan", "Cadiz", "Canlaon", "Dumaguete"],
  ...["Escalante", "Guihulngan", "Himamaylan", "Kabankalan", "La Carlota", "Sagay City", "Silay", "Sipalay"],
  ...["Talisay City", "Tanjay", "Victorias", "Bogo", "Carcar", "Danao", "Lapu-Lapu", "Mactan", "Mandaue"],
  ...["Tagbilaran", "Toledo", "Baybay", "Borongan", "Calbayog", "Catbalogan", "Maasin", "Ormoc", "Tacloban"],
  ...["Passi", "Roxas City", "Kalibo", "Boracay", "Caticlan", "Miagao", "Guiuan", "Panglao", "Loboc", "Tubigon"],
  ...["Oslob", "Moalboal", "Bantayan", "Malapascua", "Camotes", "Argao", "Minglanilla", "Balamban"],
];

const spaced = (s: string) => ` ${fold(s).replace(/[^a-z0-9]+/g, " ").trim()} `;
export const VISAYAS_NAMES = [...VISAYAS_PROVINCES, ...VISAYAS_TOWNS];
const VISAYAS = VISAYAS_NAMES.map(spaced);

/** Tells whether a query names a place in the Visayas, where the old spy photos are blank. */
export function inVisayas(query: string): boolean {
  const typed = spaced(spell(query));
  return VISAYAS.some((name) => typed.includes(name));
}

export function byProvince(entries: Entry[]): [string, Entry[]][] {
  const groups = new Map<string, Entry[]>();
  for (const e of [...entries].sort((a, b) => a.name.localeCompare(b.name)))
    groups.set(e.province, [...(groups.get(e.province) ?? []), e]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

export function nearby(from: Entry, entries: Entry[], count: number) {
  return entries
    .filter((e) => e.id !== from.id)
    .map((entry) => ({ entry, km: distanceKm(from, entry), way: bearing(from, entry) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, count);
}

/** Name, province, latitude and longitude of a town, as public/atlas/towns.json holds them, and its other names. */
export type TownRow = [string, string, number, number, string[]?];

/** Tells whether a query is the whole name of a town, with or without its province. */
function isWhole(query: string): (name: string, province: string) => boolean {
  const asked = split(readName(query).words.join(" "));
  return (name, province) => {
    const own = split(bare(name));
    const all = [...own, ...split(province)];
    return asked.length > 0 && own.every((w) => asked.includes(w)) && asked.every((w) => all.includes(w));
  };
}

export type Renamed = Town & { was: string };

/** The name of today, when a query is the old name of one town and no town has that name now. */
export function otherName(query: string, towns: TownRow[]): Renamed | null {
  const found = loosen(query, (text): (Renamed | null)[] => {
    const same = isWhole(text);
    if (towns.some(([name, province]) => same(name, province))) return [null];
    return towns.flatMap(([name, province, , , old = []]) =>
      old.filter((was) => same(was, province)).map((was) => ({ was, name, province })),
    );
  });
  return found.length === 1 ? found[0]! : null;
}

export type Picture = Spot & { name: string; km: number; way: string } & ({ entry: Entry } | { story: string });
/** A town without a page of its own. `shown` is set when the pictures in `near` show it. */
export type FarTown = { name: string; province: string; near: Picture[]; shown: boolean };

type Corners = { id: string; name: string; corners: [number, number][] };

/** The picture of a place is 12 by 9 km. A town less than 500 m from its edge does not count, as in pipeline/atlas. */
const inPicture = (at: Spot, e: Entry) =>
  distanceKm({ lon: at.lon, lat: e.lat }, e) < 5.5 && distanceKm({ lon: e.lon, lat: at.lat }, e) < 4;

const inCorners = ({ lon, lat }: Spot, corners: [number, number][]) =>
  corners.reduce((odd, [x1, y1], i) => {
    const [x2, y2] = corners.at(i - 1)!;
    return y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1 ? !odd : odd;
  }, false);

/**
 * For a town without a page of its own: the pictures that show it, or else the three pictures nearest to it.
 * Both can be places and stories. "visayas" says that each town of this name is where the old photos are blank.
 */
export function nearestPictures(
  query: string,
  towns: TownRow[],
  entries: Entry[],
  places: Corners[],
): FarTown[] | "visayas" | null {
  const now = otherName(query, towns);
  const named = loosen(now ? `${now.name}, ${now.province}` : query, (text) => {
    const same = isWhole(text);
    return towns.filter(([name, province]) => same(name, province));
  });
  // A city comes before the smaller towns that share its name.
  const cities = named.filter(([name, province]) => CITY_PLACES.has(townKey({ name, province })));
  const wanted = cities.length ? cities : named;
  const seen = wanted.filter(([, province]) => !VISAYAS_PROVINCES.includes(province));
  if (!seen.length) return wanted.length ? "visayas" : null;

  const pictures = [
    ...entries.map((e) => ({ name: e.name, lon: e.lon, lat: e.lat, entry: e })),
    ...places.map((p) => ({
      name: p.name,
      lon: p.corners.reduce((sum, c) => sum + c[0], 0) / p.corners.length,
      lat: p.corners.reduce((sum, c) => sum + c[1], 0) / p.corners.length,
      story: p.id,
    })),
  ];
  // One block for each name and province, also when the source has two rows of a town.
  const once = new Map(seen.map((row) => [townKey({ name: row[0], province: row[1] }), row]));
  // "Isabela is not on the map" would be wrong, because the map shows many towns of that province.
  const needsCity = (name: string, province: string) =>
    CITY_PLACES.has(townKey({ name, province })) && towns.some((t) => fold(t[1]) === fold(bare(name)));
  const covers = (p: (typeof pictures)[number], at: Spot) =>
    "entry" in p ? inPicture(at, p.entry) : inCorners(at, places.find((s) => s.id === p.story)!.corners);
  return [...once.values()].slice(0, 3).map(([name, province, lat, lon]) => {
    const at = { lon, lat };
    const showing = pictures.filter((p) => covers(p, at));
    return {
      name: needsCity(name, province) ? `${bare(name)} City` : bare(name),
      province,
      shown: showing.length > 0,
      near: (showing.length ? showing : pictures)
        .map((p) => ({ ...p, km: distanceKm(at, p), way: bearing(at, p) }))
        .sort((a, b) => a.km - b.km)
        .slice(0, 3),
    };
  });
}

/** The other towns that a picture shows, for a sentence such as "Antipolo, Cainta and Taytay". */
export function alsoShown({ name, also = [] }: Pick<Entry, "name" | "also">): string {
  const plain = (s: string) => s.replace(/ City$/, "");
  const towns = [...new Set(also.map((t) => plain(t.name)))].filter((t) => t !== plain(name));
  return towns.length < 2 ? (towns[0] ?? "") : `${towns.slice(0, -1).join(", ")} and ${towns.at(-1)}`;
}

/** Keeps the answer of today's puzzle off the map until the next day. */
export function hideScene(entries: Entry[], scene: string): Entry[] {
  return entries.filter((e) => e.game !== scene);
}
