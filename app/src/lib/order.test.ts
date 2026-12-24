import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sceneOfDay } from "./game";

type Row = { id: string; photo: string; lon: number; lat: number };
const scenes = JSON.parse(readFileSync("public/game/scenes.json", "utf8")) as Row[];
const ids = scenes.map((s) => s.id);

/**
 * The puzzles of the first 60 days, as they were on 23 December 2026: number, film photo and position.
 * Saved guesses belong to these days, so another photo under an old number would change finished games.
 */
const DAYS = [
  "g042 D3C1218-401686A036 120.56124 14.40147",
  "g053 D3C1218-401686A019 121.45002 16.83004",
  "g059 D3C1215-300958A045 121.07946 12.35022",
  "g027 D3C1217-401890A018 125.15186 6.09201",
  "g008 D3C1215-300958F032 121.34968 14.36021",
  "g020 D3C1215-300958F023 121.53015 15.76337",
  "g026 D3C1218-401675A020 120.33999 16.62042",
  "g023 D3C1217-401890A011 125.76823 7.09162",
  "g055 D3C1215-300958F016 121.80006 16.93017",
  "g005 D3C1218-401686A035 120.91982 14.46942",
  "g003 D3C1215-300958F030 121.06255 14.72358",
  "g032 D3C1217-401890A011 124.03806 7.3241",
  "g048 D3C1218-401675A010 120.56756 18.19007",
  "g052 D3C1217-401890A012 126.22005 6.96082",
  "g051 D3C1217-401890A017 124.70008 6.24173",
  "g057 D3C1218-401653A019 117.8361 8.80154",
  "g046 D3C1215-300958F014 121.88991 17.17173",
  "g054 D3C1218-301143F012 120.38987 17.5608",
  "g024 D3C1218-401675A027 119.95003 15.54001",
  "g004 D3C1218-401675F029 120.32026 15.13602",
  "g011 D3C1215-300958F034 120.65966 14.08027",
  "g040 D3C1217-401890A003 124.62552 8.49729",
  "g030 D3C1218-401686F017 120.97813 17.08894",
  "g038 D3C1215-300958F029 121.62988 14.76442",
  "g013 D3C1218-401686F035 120.50839 14.44464",
  "g033 D3C1218-401653A016 117.99703 9.2445",
  "g043 D3C1217-401890A019 125.31214 5.87404",
  "g056 D3C1215-300958F012 121.73005 17.6128",
  "g002 D3C1218-401675A024 120.23031 16.0083",
  "g021 D3C1215-300958A037 120.87113 13.6801",
  "g017 D3C1218-401675F022 120.65759 16.1498",
  "g039 D3C1218-401686A032 121.15996 14.91",
  "g041 D3C1218-401686A009 121.83014 18.25831",
  "g047 D3C1218-401675F031 120.26997 14.82001",
  "g045 D3C1215-300958A006 122.15146 18.52923",
  "g036 D3C1218-401675A021 120.74003 16.46002",
  "g009 D3C1215-300958F044 121.34997 12.33365",
  "g022 D3C1215-300958F045 121.08002 12.21004",
  "g031 D3C1217-401890A009 123.85004 7.67173",
  "g058 D3C1218-401686A026 121.12004 15.81001",
  "g029 D3C1215-300958A026 121.39996 15.39001",
  "g044 D3C1215-300958F032 121.45103 14.29093",
  "g060 D3C1218-401675A027 120.59002 15.48001",
  "g015 D3C1215-300958F033 121.23377 14.17283",
  "g049 D3C1215-300958F034 120.97518 14.01345",
  "g010 D3C1215-100137F012 120.0202 11.86832",
  "g001 D3C1217-401890A018 124.36211 6.13492",
  "g012 D3C1218-401686A035 121.18979 14.48168",
  "g025 D3C1217-401890A014 125.34106 6.69013",
  "g016 D3C1215-300958A032 121.44988 14.43085",
  "g007 D3C1218-301143F021 120.02283 16.17826",
  "g037 D3C1217-401890A019 125.22897 5.84157",
  "g019 D3C1217-401517F004 120.55643 18.12029",
  "g050 D3C1217-401890A003 125.76593 8.42879",
  "g028 D3C1215-300958F038 121.18017 13.3919",
  "g034 D3C1215-300958F039 121.34246 13.19162",
  "g035 D3C1215-300958F036 121.0298 13.78164",
  "g014 D3C1215-300958F006 122.16273 18.47009",
  "g006 D3C1215-100136F024 121.08021 18.58833",
  "g018 D3C1215-300958F034 121.01996 14.07997",
];
const FIRST = DAYS.map((day) => day.split(" ")[0]!);
const days = (list: string[]) => FIRST.map((_, i) => sceneOfDay(list, i + 1));

it("the first 60 days keep their puzzles", () => {
  expect(days(ids)).toEqual(FIRST);
});

it("the first 60 days keep their photos, and not only the numbers", () => {
  const facts = new Map(scenes.map((s) => [s.id, `${s.id} ${s.photo} ${s.lon} ${s.lat}`]));
  expect(days(ids).map((id) => facts.get(id))).toEqual(DAYS);
});

it("a new photo does not change a day that already has a puzzle", () => {
  const old = ids.filter((id) => FIRST.includes(id));
  expect(days([...old, "g061"])).toEqual(FIRST);
  expect(sceneOfDay([...old, "g061"], 61)).toBe("g061");
  expect(days(["a-new-one", ...old])).toEqual(FIRST);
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
