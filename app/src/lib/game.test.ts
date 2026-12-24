import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addGuess,
  bearing,
  dayDate,
  dayNumber,
  distanceKm,
  grade,
  kmText,
  missedYesterday,
  readSaved,
  recordText,
  sceneOfDay,
  shareText,
  WIN_KM,
} from "./game";

const manila = { lon: 120.98, lat: 14.59 };
const cebu = { lon: 123.9, lat: 10.3 };

describe("saved guesses", () => {
  it.each(["null", "[]", "7", "{broken", '{"1":null}', '{"1":[{"lon":"x","lat":2}]}', '{"1":[null]}'])(
    "treats %s as no guesses",
    (raw) => {
      expect(readSaved(raw)["1"] ?? []).toEqual([]);
    },
  );

  it("keeps good guesses, at most five", () => {
    expect(readSaved(JSON.stringify({ "3": [manila] }))).toEqual({ "3": [manila] });
    expect(readSaved(JSON.stringify({ "3": Array(9).fill(manila) }))["3"]).toHaveLength(5);
  });

  it("keeps a guess that another tab made first", () => {
    expect(addGuess([], [manila], cebu, cebu)).toEqual([manila, cebu]);
    expect(addGuess([manila], [], cebu, cebu)).toEqual([manila, cebu]);
  });

  it("adds nothing after the other tab has finished the puzzle", () => {
    expect(addGuess([], [cebu], manila, cebu)).toEqual([cebu]);
    expect(addGuess([], Array(5).fill(manila), manila, cebu)).toHaveLength(5);
  });
});

describe("distance and direction", () => {
  it("measures Manila to Cebu at about 570 km", () => {
    expect(distanceKm(manila, cebu)).toBeGreaterThan(560);
    expect(distanceKm(manila, cebu)).toBeLessThan(580);
  });

  it("says which way to go from the guess", () => {
    expect(bearing(manila, cebu)).toBe("southeast");
    expect(bearing(cebu, manila)).toBe("northwest");
    expect(bearing(manila, { lon: 120.98, lat: 16 })).toBe("north");
  });
});

describe("daily puzzle", () => {
  const scenes = JSON.parse(readFileSync("../data/game/scenes.json", "utf8")) as { id: string; difficulty: number }[];
  const ids = scenes.map((s) => s.id);

  it("changes at midnight in Manila, not at midnight UTC", () => {
    const before = new Date("2026-12-23T15:59:00Z");
    const after = new Date("2026-12-23T16:01:00Z");
    expect(dayNumber(after) - dayNumber(before)).toBe(1);
  });

  it("knows the date of each puzzle", () => {
    expect(dayDate(1)).toBe("2026-12-23");
    expect(dayDate(10)).toBe("2027-01-01");
    expect(dayDate(dayNumber(new Date("2027-01-04T17:00:00Z")))).toBe("2027-01-05");
  });

  it("starts at 1 and never goes below it", () => {
    expect(dayNumber(new Date("2026-12-23T04:00:00Z"))).toBe(1);
    expect(dayNumber(new Date("2020-01-01T00:00:00Z"))).toBe(1);
  });

  it("uses every scene once before it repeats", () => {
    const more = [...ids, "g999", "g998"];
    const round = more.map((_, i) => sceneOfDay(more, i + 1));
    expect([...round].sort()).toEqual([...more].sort());
    expect(round.slice(-2)).toEqual(["g998", "g999"]);
    expect(sceneOfDay(more, more.length + 1)).toBe(round[0]);
  });

  it("does not show a photo two days in a row after another one left the set", () => {
    for (const gone of ids) {
      const left = ids.filter((id) => id !== gone);
      const round = Array.from({ length: 61 }, (_, i) => sceneOfDay(left, i + 1));
      expect(round.every((id, i) => left.includes(id) && id !== round[i + 1])).toBe(true);
    }
  });

  it("has no scene without photos", () => {
    expect(sceneOfDay([], 1)).toBe("");
  });

  it("opens with Corregidor and an easier first week", () => {
    const first = [1, 2, 3, 4, 5, 6].map((day) => sceneOfDay(ids, day));
    expect(first[0]).toBe("g042");
    for (const id of first) expect(scenes.find((s) => s.id === id)!.difficulty).toBeLessThan(3);
  });
});

describe("yesterday's photo", () => {
  const scenes = ["g042", "g053"].map((id) => ({ id, ...manila }));
  const win = [manila];

  it("is missed by a player who finished a game before, and did not finish yesterday", () => {
    expect(missedYesterday({ 2: win }, scenes, 4)).toBe(true);
    expect(missedYesterday({ 2: win, 3: [cebu] }, scenes, 4)).toBe(true);
  });

  it("is not missed by a new player, on the first day, or after a finished game", () => {
    expect(missedYesterday({}, scenes, 4)).toBe(false);
    expect(missedYesterday({ 4: [cebu] }, scenes, 4)).toBe(false);
    expect(missedYesterday({}, scenes, 1)).toBe(false);
    expect(missedYesterday({ 3: win }, scenes, 4)).toBe(false);
    expect(missedYesterday({ 3: Array(5).fill(cebu) }, scenes, 4)).toBe(false);
  });
});

describe("more photos than the first 60 days", () => {
  it("shows each of 241 photos once before the set starts again", () => {
    const many = Array.from({ length: 241 }, (_, i) => `g${String(i + 1).padStart(3, "0")}`);
    const round = many.map((_, i) => sceneOfDay(many, i + 1));
    expect(new Set(round).size).toBe(241);
    expect(round.slice(60)).toEqual(many.slice(60));
    expect(sceneOfDay(many, 242)).toBe(round[0]);
  });
});

describe("distance in words", () => {
  it("never calls a miss the winning distance", () => {
    expect(kmText(25.72)).toBe("just over 25 km");
    expect(kmText(27.6)).toBe("30 km");
    expect(kmText(24.9)).toBe("25 km");
    expect(kmText(9)).toBe("under 10 km");
    expect(kmText(973)).toBe("975 km");
  });
});

describe("result", () => {
  it("wins inside the radius and not outside it", () => {
    expect(grade(WIN_KM - 0.1)).toBe("hit");
    expect(grade(WIN_KM + 0.1)).toBe("close");
    expect(grade(900)).toBe("far");
  });

  it("writes a share text that does not give the answer away", () => {
    const text = shareText(7, [320, 90, 12], true);
    expect(text).toContain("#7");
    expect(text).toContain("3/5");
    expect(text.toLowerCase()).not.toContain("cebu");
    expect(shareText(7, [320, 300, 290, 280, 270], false)).toContain("X/5");
  });

  it("says how close the best guess came", () => {
    expect(shareText(7, [320, 84, 300, 290, 280], false)).toContain("closest: 85 km");
    expect(shareText(7, [320, 3], true)).toContain("closest: under 10 km");
    expect(shareText(7, [320, 26, 300, 290, 280], false)).toContain("closest: just over 25 km");
  });

  it("leaves the distance out when there is none", () => {
    for (const kms of [[], [NaN], [Infinity, NaN]]) expect(shareText(7, kms, false)).not.toMatch(/closest|NaN|Infinity/);
    expect(shareText(7, [NaN, 84], false)).toContain("closest: 85 km");
  });
});

describe("the record above a new puzzle", () => {
  const scenes = ["g042", "g053"].map((id) => ({ id, ...manila }));
  const win = [manila];
  const loss = Array(5).fill(cebu);
  const text = (saved: unknown, today = 5) => recordText(readSaved(JSON.stringify(saved)), scenes, today);

  it("counts the finished games, and the wins in a row up to yesterday", () => {
    expect(text({ 1: loss, 2: win, 3: win, 4: win })).toBe("4 played, 3 wins in a row");
    expect(text({ 4: win })).toBe("1 played, 1 win in a row");
  });

  it("ends the row after a loss and after a day without a finished game", () => {
    expect(text({ 3: win, 4: loss })).toBe("2 played");
    expect(text({ 2: win, 3: win })).toBe("2 played");
    expect(text({ 1: win, 2: win, 4: win })).toBe("3 played, 1 win in a row");
    expect(text({ 2: win, 3: [cebu], 4: win })).toBe("2 played, 1 win in a row");
  });

  it("does not count today until it is over", () => {
    expect(text({ 3: win, 4: win, 5: [cebu] })).toBe("2 played, 2 wins in a row");
    expect(text({ 3: win, 4: win, 5: win })).toBe("3 played, 3 wins in a row");
    expect(text({ 3: win, 4: win, 5: loss })).toBe("3 played");
  });

  it("shows nothing to a new player or for a damaged save", () => {
    for (const saved of [{}, null, [], 7, { 1: [] }, { 2: [cebu] }, { 1: null }, { 1: [{ lon: "x" }] }])
      expect(text(saved)).toBe("");
    for (const day of ["0", "-1", "1.5", "01", "abc", "9", "1e0", ""])
      expect(recordText({ [day]: win }, scenes, 5), day).toBe("");
    expect(recordText({ 1: win }, [], 5)).toBe("");
  });

  it("does not count guesses that are not on the Earth", () => {
    for (const spot of [{ lon: 181, lat: 91 }, { lon: 120, lat: 90.1 }, { lon: -180.1, lat: 12 }, { lon: 1e308, lat: 12 }]) {
      expect(readSaved(JSON.stringify({ 4: Array(5).fill(spot) }))).toEqual({ 4: [] });
      expect(text({ 3: win, 4: Array(5).fill(spot) })).toBe("1 played");
      expect(text({ 4: [spot, manila] })).toBe("1 played, 1 win in a row");
    }
    expect(readSaved(JSON.stringify({ 4: [{ lon: -180, lat: 90 }] }))["4"]).toHaveLength(1);
  });
});
