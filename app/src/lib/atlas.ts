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

/** Finds places by town or province. A match on the town comes first, then towns that a neighbour's picture shows. */
export function find(entries: Entry[], query: string): Hit[] {
  const words = fold(query).split(/[\s,]+/).filter(Boolean);
  if (!words.length) return [];
  const matches = (t: Town) => words.every((w) => fold(`${t.name} ${t.province}`).includes(w));
  const inName = (t: Town) => words.every((w) => fold(t.name).includes(w));
  const own = entries
    .filter(matches)
    .sort((a, b) => Number(inName(b)) - Number(inName(a)) || a.name.localeCompare(b.name));
  const shown = entries
    .flatMap((entry) => (entry.also ?? []).map((town) => ({ entry, town })))
    .filter(({ town }) => matches(town) && words.some((w) => fold(town.name).includes(w)))
    .sort((a, b) => a.town.name.localeCompare(b.town.name));
  return [...own.map((entry) => ({ entry })), ...shown];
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
