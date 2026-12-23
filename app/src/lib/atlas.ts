import { bearing, distanceKm, type Spot } from "./game";

/** One place on the map page: an old photo and a recent picture of the same 12 by 9 km. */
export type Entry = Spot & {
  id: string;
  name: string;
  province: string;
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

/** Finds places by town or province. A match on the town comes first. */
export function find(entries: Entry[], query: string): Entry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const inName = (e: Entry) => words.every((w) => fold(e.name).includes(w));
  return entries
    .filter((e) => words.every((w) => fold(`${e.name} ${e.province}`).includes(w)))
    .sort((a, b) => Number(inName(b)) - Number(inName(a)) || a.name.localeCompare(b.name));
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
