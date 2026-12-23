import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { Story } from "../types";
import { byTheme } from "./themes";

const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];

it("puts every story under its theme, once", () => {
  const ids = Object.fromEntries(byTheme(stories).map(([theme, list]) => [theme, list.map((s) => s.id).sort()]));
  expect(ids).toEqual({
    "Volcanoes and mudflows": ["botolan", "mapanuepe", "pinatubo", "taal"],
    "Rivers that moved": ["kabacan", "macabebe", "tayug", "tuguegarao"],
    "Dams and lakes": ["pulangi", "sanroque"],
    "New land and lost land by the sea": ["bulacan", "davao", "manila", "navotas"],
    "Growing towns and cities": ["alabang", "cagayandeoro", "cebu", "dasmarinas", "lamesa", "tacloban"],
    "Airports and old bases": ["gensan", "newclark", "subic"],
    "Factories, mines and power": ["calamba", "kawit", "santacruz", "solar", "tagoloan"],
  });
});

it("never loses a story, also when its theme is missing or has a mistake", () => {
  const broken = [undefined, null, "", "constructor", "Dams and lakes "].map((theme, i) => ({ ...stories[i]!, theme }));
  const groups = byTheme([...broken, stories[6]!] as Story[]);
  expect(groups.map(([theme, list]) => [theme, list.length])).toEqual([
    ["Dams and lakes", 1],
    ["More places", 5],
  ]);
});

it("leaves out a theme without stories", () => {
  expect(byTheme([])).toEqual([]);
  expect(byTheme(stories.slice(0, 1)).map(([theme]) => theme)).toEqual(["Volcanoes and mudflows"]);
});
