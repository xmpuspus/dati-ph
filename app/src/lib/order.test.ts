import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sceneOfDay } from "./game";

const ids = (JSON.parse(readFileSync("public/game/scenes.json", "utf8")) as { id: string }[]).map((s) => s.id);

/** The puzzles of the first 60 days, as they were on 23 December 2026. Saved guesses belong to these days. */
const FIRST =
  "g042 g053 g059 g027 g008 g020 g026 g023 g055 g005 g003 g032 g048 g052 g051 g057 g046 g054 g024 g004 g011 g040 g030 g038 g013 g033 g043 g056 g002 g021 g017 g039 g041 g047 g045 g036 g009 g022 g031 g058 g029 g044 g060 g015 g049 g010 g001 g012 g025 g016 g007 g037 g019 g050 g028 g034 g035 g014 g006 g018".split(
    " ",
  );
const days = (list: string[]) => FIRST.map((_, i) => sceneOfDay(list, i + 1));

it("the first 60 days keep their puzzles", () => {
  expect(days(ids)).toEqual(FIRST);
});

it("a new photo does not change a day that already has a puzzle", () => {
  expect(days([...ids, "g061"])).toEqual(FIRST);
  expect(sceneOfDay([...ids, "g061"], 61)).toBe("g061");
  expect(days(["a-new-one", ...ids])).toEqual(FIRST);
});

it("the order of the file does not matter", () => {
  expect(days([...ids].reverse())).toEqual(FIRST);
});

it("a photo that leaves the set does not break a day", () => {
  const left = ids.filter((id) => id !== FIRST[4]);
  for (let day = 1; day <= 130; day++) expect(left).toContain(sceneOfDay(left, day));
  expect(sceneOfDay(left, 4)).toBe(FIRST[3]);
  expect(sceneOfDay(left, 6)).toBe(FIRST[5]);
});
