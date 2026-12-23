import { CITIES } from "./cities";
import { bearing, distanceKm, type Spot } from "./game";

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
    .toLowerCase()
    .trim();

/** A search result. `town` is set when the picture of a neighbour shows the town. */
export type Hit = { entry: Entry; town?: Town };

const split = (s: string) => [...new Set(fold(s).split(/[\s,-]+/).filter(Boolean))];

/** No name or title is as long as this. A longer text only slows the page down. */
export const LONGEST_QUERY = 100;

const spell = (query: string) =>
  fold(query.slice(0, LONGEST_QUERY))
    .replace(/\bsta\b\.?/g, "santa ")
    .replace(/\bsto\b\.?/g, "santo ")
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
  const has = (text: string, word: string) =>
    whole ? split(read(text, ask)).includes(word) : read(text, ask).includes(word);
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
  return [...own.map((entry) => ({ entry })), ...shown];
}

/** Checks a text word by word. Someone who still types has the start of a word. */
function fits(text: string, { words, whole }: Pick<Ask, "words" | "whole">): boolean {
  const has = split(text);
  return words.length > 0 && words.every((w) => has.some((h) => (whole ? h === w : h.startsWith(w))));
}

/** The towns of the stories in the Visayas. The map has no place there, so only the stories can answer for them. */
const STORY_TOWNS: Record<string, Town[]> = {
  cebu: ["Cebu", "Mactan", "Lapu-Lapu", "Mandaue"].map((name) => ({ name, province: "Cebu" })),
  tacloban: [{ name: "Tacloban", province: "Leyte" }],
};

/** Finds stories by the name of their place, or by a town in STORY_TOWNS. The province alone does not count. */
export const findStories = <T extends { id: string; name: string }>(places: T[], query: string, onMap = false): T[] =>
  loosen(query, (words) => findNamed(places, words), onMap);

function findNamed<T extends { id: string; name: string }>(places: T[], query: string): T[] {
  const ask = readName(query);
  const asked = ({ name, province }: Town) =>
    fits(`${name} ${province}`, ask) && ask.words.some((w) => fits(name, { ...ask, words: [w] }));
  return places.filter((p) => fits(read(p.name, ask), ask) || STORY_TOWNS[p.id]?.some(asked));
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

/** Keeps the answer of today's puzzle off the map until the next day. */
export function hideScene(entries: Entry[], scene: string): Entry[] {
  return entries.filter((e) => e.game !== scene);
}
