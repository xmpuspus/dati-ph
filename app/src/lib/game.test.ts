import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addGuess, bearing, dayDate, dayNumber, distanceKm, grade, kmText, order, readSaved, shareText, WIN_KM } from "./game";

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
    const ids = Array.from({ length: 60 }, (_, i) => `g${i}`);
    const seen = new Set(order(ids));
    expect(seen.size).toBe(60);
    expect(order(ids)).toEqual(order(ids));
    expect(order(ids)).not.toEqual(ids);
  });

  it("opens with Corregidor and an easier first week", () => {
    const scenes = JSON.parse(readFileSync("../data/game/scenes.json", "utf8")) as { id: string; difficulty: number }[];
    const first = order(scenes.map((s) => s.id)).slice(0, 6);
    expect(first[0]).toBe("g042");
    for (const id of first) expect(scenes.find((s) => s.id === id)!.difficulty).toBeLessThan(3);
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
});
