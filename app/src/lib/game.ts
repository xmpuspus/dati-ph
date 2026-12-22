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

/** Counts puzzles from the first day. A new one starts at midnight in Manila. */
export function dayNumber(now: Date): number {
  const day = Math.floor((now.getTime() + MANILA - FIRST_DAY) / DAY);
  return Math.max(1, day + 1);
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
