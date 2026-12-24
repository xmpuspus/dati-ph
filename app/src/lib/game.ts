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
  const within = (n: unknown, most: number) => typeof n === "number" && Math.abs(n) <= most;
  return typeof p === "object" && p !== null && within(p.lon, 180) && within(p.lat, 90);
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

/**
 * The scenes of the first 60 days. Saved guesses belong to these days, so an id must never move.
 * The list opens with Corregidor and keeps the hardest photos out of the first week.
 */
const FIRST_DAYS = [
  ..."g042 g053 g059 g027 g008 g020 g026 g023 g055 g005 g003 g032 g048 g052 g051".split(" "),
  ..."g057 g046 g054 g024 g004 g011 g040 g030 g038 g013 g033 g043 g056 g002 g021".split(" "),
  ..."g017 g039 g041 g047 g045 g036 g009 g022 g031 g058 g029 g044 g060 g015 g049".split(" "),
  ..."g010 g001 g012 g025 g016 g007 g037 g019 g050 g028 g034 g035 g014 g006 g018".split(" "),
];

/** Returns the scene of one day. New photos come after the stored list, and then the set starts again. */
export function sceneOfDay(ids: string[], day: number): string {
  const days = [...FIRST_DAYS, ...ids.filter((id) => !FIRST_DAYS.includes(id)).sort()];
  const scene = days[(day - 1) % days.length]!;
  if (ids.includes(scene)) return scene;
  // This photo left the set. A photo from half a round away takes its day, so that no photo shows two days in a row.
  const left = days.filter((id) => ids.includes(id));
  return left[(day - 1 + Math.floor(left.length / 2)) % left.length] ?? "";
}

/** How the game of one day ended. A game that is not finished is open. */
function resultOf(saved: Saved, scenes: (Spot & { id: string })[], day: number): "won" | "lost" | "open" {
  const id = sceneOfDay(
    scenes.map((s) => s.id),
    day,
  );
  const guesses = saved[day] ?? [];
  const answer = scenes.find((s) => s.id === id);
  if (!answer || !isOver(guesses, answer)) return "open";
  return guesses.some((g) => distanceKm(g, answer) <= WIN_KM) ? "won" : "lost";
}

/** True for a player who finished a game on an earlier day, and did not finish the one of yesterday. */
export function missedYesterday(saved: Saved, scenes: (Spot & { id: string })[], today: number): boolean {
  if (today < 2 || resultOf(saved, scenes, today - 1) !== "open") return false;
  return Array.from({ length: today - 2 }, (_, i) => i + 1).some((day) => resultOf(saved, scenes, day) !== "open");
}

/** Says how many games a player finished, and how many wins in a row lead up to today. A new player gets no text. */
export function recordText(saved: Saved, scenes: (Spot & { id: string })[], today: number): string {
  const result = (day: number) => resultOf(saved, scenes, day);
  const played = Object.keys(saved).filter((key) => {
    const day = Number(key);
    return Number.isInteger(day) && String(day) === key && day >= 1 && day <= today && result(day) !== "open";
  }).length;
  if (!played) return "";
  let wins = 0;
  // Today joins the row when its game is over. Until then the row ends yesterday.
  for (let day = result(today) === "open" ? today - 1 : today; day >= 1 && result(day) === "won"; day--) wins++;
  return `${played} played${wins ? `, ${wins} ${wins === 1 ? "win" : "wins"} in a row` : ""}`;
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
  const best = Math.min(...kms.filter(Number.isFinite));
  const closest = Number.isFinite(best) ? `, closest: ${kmText(best)}` : "";
  return `Saan ito? #${day}  ${won ? kms.length : "X"}/${TRIES}${closest}\n${marks}\nGuess the place from a 1970s or 1980s spy photo.`;
}
