import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Stop, Story } from "../types";
import { readPair, type Pair } from "./address";
import type { Entry } from "./atlas";
import { creditLine, entrySides, homeLine, introLine, startsWithLandsat, storySide } from "./captions";

const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];

describe("the line that says what the pictures are", () => {
  const line = (id: string, query = "") => {
    const place = places.find((p) => p.id === id)!;
    return introLine(readPair(query, place, stories.find((s) => s.id === id)!), place);
  };

  it("names the spy photo and its year", () => {
    expect(line("manila")).toBe("US spy satellite photo from 1984. Drag the line to see today.");
    expect(line("taal", "?from=1979&to=2026")).toBe("US spy satellite photo from 1979. Drag the line to see today.");
  });

  it("does not call an older picture today", () => {
    expect(line("manila", "?from=1984&to=1995")).toBe("US spy satellite photo from 1984. Drag the line to see 1995.");
  });

  it("does not call a Landsat picture a spy photo, and says where the spy photo is", () => {
    expect(line("taal")).toBe(
      "Satellite pictures from 1990 and 2026. Drag the line to compare. Pick 1979 for the spy satellite photo.",
    );
    expect(line("taal", "?from=1990&to=2002")).toContain("Satellite pictures from 1990 and 2002.");
  });

  it("describes the usual pictures when the years in the address are wrong", () => {
    for (const bad of ["?", "?from=&to=", "?from=abc&to=9999", "?from=<b>&to=%E0%A4%A", "?from=2026&to=1990"])
      expect(line("taal", bad), bad).toBe(line("taal"));
  });

  it("does not name a picture that a place does not have", () => {
    const taal = places.find((p) => p.id === "taal")!;
    const [, left, right] = taal.stops as [Stop, Stop, Stop];
    expect(introLine({ left, right }, { ...taal, stops: [left, right] })).toBe(
      "Satellite pictures from 1990 (Landsat) and 1992. Drag the line to see what changed.",
    );
    expect(introLine({} as Pair, { ...taal, stops: [] })).toBe("");
  });

  it("names Landsat, and never a spy photo, for a place that has none", () => {
    expect(line("cebu")).toBe("Satellite pictures from 1973 (Landsat) and 2025. Drag the line to see what changed.");
    for (const place of places.filter(startsWithLandsat))
      for (const right of place.stops.slice(1)) {
        const left = place.stops[0]!;
        const texts = [
          introLine({ left, right }, place),
          creditLine([left, right], place),
          storySide(place, left).detail,
        ];
        for (const text of texts) expect(text).toContain("Landsat");
        expect(texts.join(" ")).not.toMatch(/spy/i);
      }
  });
});

it("the pages that name Cebu and Tacloban name every story that starts with a Landsat picture", () => {
  expect(places.filter(startsWithLandsat).map((p) => p.id)).toEqual(["cebu", "tacloban"]);
  const links = readFileSync("src/components/CebuAndTacloban.tsx", "utf8").match(/link\("\/\w+"/g);
  expect(links).toEqual(['link("/cebu"', 'link("/tacloban"']);
});

describe("the first sentence of the site", () => {
  const line = (id: string, query = "") => {
    const place = places.find((p) => p.id === id)!;
    return homeLine(readPair(query, place, stories.find((s) => s.id === id)!), place);
  };

  it("says what the site shows and what to do", () => {
    expect(line(places[0]!.id)).toBe(
      "Drag the yellow line to compare a US spy satellite photo of the Philippines from 1984 with today.",
    );
  });

  it("follows the chosen year, and never calls a Landsat picture a spy photo", () => {
    expect(line("pinatubo", "?from=1984&to=1992")).toContain("from 1984 with 1992.");
    expect(line("cebu")).toBe(
      "Drag the yellow line to compare a satellite picture of the Philippines from 1973 with today.",
    );
  });
});

describe("the credit", () => {
  const spy = { source: "spy", date: "1984-02-21" } as const;
  const landsat = { source: "landsat", date: "1995-04-02" } as const;
  const sentinel = { source: "sentinel", date: "2025-01-06" } as const;
  const DATI = "Lined up by Dati, CC BY 4.0.";

  it("names only the sources of the two pictures, with the words that Copernicus asks for", () => {
    expect(creditLine([spy, sentinel])).toBe(`Pictures: USGS. Contains modified Copernicus Sentinel data 2025. ${DATI}`);
    expect(creditLine([landsat, sentinel])).toBe(creditLine([spy, sentinel]));
    expect(creditLine([spy, landsat])).toBe(`Pictures: USGS. ${DATI}`);
  });

  it("gives the year of each Sentinel picture on the screen once", () => {
    const later = { ...sentinel, date: "2026-02-10" };
    expect(creditLine([later, sentinel])).toContain("Copernicus Sentinel data 2025 and 2026.");
    expect(creditLine([sentinel, sentinel])).toContain("Copernicus Sentinel data 2025.");
  });

  it("names Landsat only for a place without a spy photo", () => {
    const [taal, cebu] = ["taal", "cebu"].map((id) => places.find((p) => p.id === id)!);
    expect(creditLine([landsat, sentinel], cebu)).toBe(
      `Pictures: USGS Landsat. Contains modified Copernicus Sentinel data 2025. ${DATI}`,
    );
    expect(creditLine([landsat, landsat], cebu)).toBe(`Pictures: USGS Landsat. ${DATI}`);
    expect(creditLine([landsat, sentinel], taal)).toBe(creditLine([landsat, sentinel]));
  });

  it("does not give the USGS a picture that it did not make", () => {
    const unknown = ["drone", "", null, "constructor"].map((source) => ({ source, date: "2020-01-01" })) as unknown as Stop[];
    expect(creditLine([...unknown, sentinel])).toBe(`Contains modified Copernicus Sentinel data 2025. ${DATI}`);
    expect(creditLine(unknown)).toBe("");
    expect(creditLine([])).toBe("");
  });
});

it("a map place has a spy photo and a Sentinel-2 picture, each with its date and a text for a screen reader", () => {
  const entries = JSON.parse(readFileSync("public/atlas/index.json", "utf8")) as Entry[];
  const entry = entries.find((e) => e.id === "abucay-bataan")!;
  const [left, right] = entrySides(entry);
  expect(left).toEqual({
    src: entry.then,
    label: "1984",
    detail: "Spy satellite, 21 February 1984",
    alt: "Abucay, Bataan from space on 21 February 1984",
  });
  expect(right).toMatchObject({ src: entry.now, label: "2025", detail: "Sentinel-2, 6 January 2025" });
});

describe("a picture of a story", () => {
  const taal = places.find((p) => p.id === "taal")!;

  it("has its date, a small copy and a text for a screen reader", () => {
    expect(storySide(taal, taal.stops[1]!)).toEqual({
      src: "/scenes/taal/1990.webp",
      small: "/scenes/taal/1990-m.webp",
      thumb: undefined,
      label: "1990",
      detail: "Landsat, 15 July 1990",
      alt: "Taal Volcano from space on 15 July 1990",
    });
  });

  it("shows the tiny copy only for the oldest picture, because the tiny copy is of that picture", () => {
    for (const place of [taal, places.find((p) => p.id === "cebu")!])
      expect(place.stops.map((s) => storySide(place, s).thumb)).toEqual([
        `/scenes/${place.id}/thumb.webp`,
        ...Array(4).fill(undefined),
      ]);
  });
});
