export type Spot = { lon: number; lat: number };
export type Grade = "hit" | "close" | "warm" | "far";

export const TRIES = 5;
export const WIN_KM = 25;

const FIRST_DAY = Date.UTC(2026, 11, 23);
const DAY = 86_400_000;
const MANILA = 8 * 3_600_000;
const WAYS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: Spot, b: Spot): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Rounds a distance for reading. A near miss must not read as the winning distance. */
export function kmText(km: number): string {
  if (km < 10) return "under 10 km";
  const round = Math.round(km / 5) * 5;
  return km > WIN_KM && round === WIN_KM ? `just over ${WIN_KM} km` : `${round} km`;
}

/** Names the way from the guess to the answer. */
export function bearing(from: Spot, to: Spot): string {
  const dLon = rad(to.lon - from.lon);
  const y = Math.sin(dLon) * Math.cos(rad(to.lat));
  const x =
    Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) -
    Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(dLon);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return WAYS[Math.round(((deg + 360) % 360) / 45) % 8]!;
}

export type Saved = Record<string, Spot[]>;

const isSpot = (s: unknown): s is Spot => {
  const p = s as Spot | null;
  return typeof p === "object" && p !== null && Number.isFinite(p.lon) && Number.isFinite(p.lat);
};

/** Reads the stored guesses and drops anything that is not a guess. */
export function readSaved(raw: string | null): Saved {
  let all: unknown;
  try {
    all = JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
  if (typeof all !== "object" || all === null || Array.isArray(all)) return {};
  return Object.fromEntries(
    Object.entries(all).map(([day, list]) => [day, Array.isArray(list) ? list.filter(isSpot).slice(0, TRIES) : []]),
  );
}

export function isOver(guesses: Spot[], answer: Spot): boolean {
  return guesses.length >= TRIES || guesses.some((g) => distanceKm(g, answer) <= WIN_KM);
}

/** Adds a guess to the longer of the two lists, because another tab can be ahead of this one. */
export function addGuess(here: Spot[], stored: Spot[], pin: Spot, answer: Spot): Spot[] {
  const have = stored.length > here.length ? stored : here;
  return isOver(have, answer) ? have : [...have, pin];
}

/** Counts puzzles from the first day. A new one starts at midnight in Manila. */
export function dayNumber(now: Date): number {
  const day = Math.floor((now.getTime() + MANILA - FIRST_DAY) / DAY);
  return Math.max(1, day + 1);
}

/** Returns the date of a puzzle in Manila, as year-month-day. */
export function dayDate(day: number): string {
  return new Date(FIRST_DAY + (day - 1) * DAY).toISOString().slice(0, 10);
}

/** Puts the scenes in a fixed mixed order, so that every visitor gets the same one each day. */
export function order(ids: string[]): string[] {
  const out = [...ids].sort();
  // This seed opens with Corregidor and keeps the hardest photos out of the first week.
  let seed = 848;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    const j = (seed >>> 8) % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Returns the scene of one day. The set starts again after its last scene. */
export function sceneOfDay(ids: string[], day: number): string {
  const mixed = order(ids);
  return mixed[(day - 1) % mixed.length] ?? "";
}

export function grade(km: number): Grade {
  if (km <= WIN_KM) return "hit";
  if (km <= 100) return "close";
  if (km <= 300) return "warm";
  return "far";
}

const BAR: Record<Grade, string> = { hit: "◉", close: "◍", warm: "◌", far: "·" };

export function shareText(day: number, kms: number[], won: boolean): string {
  const marks = kms.map((k) => BAR[grade(k)]).join(" ");
  return `Saan ito? #${day}  ${won ? kms.length : "X"}/${TRIES}\n${marks}\nGuess the place from a 1970s or 1980s spy photo.`;
}
