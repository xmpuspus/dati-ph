import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Stop, Story } from "../types";
import { readPair, type Pair } from "./address";
import { creditLine, introLine, startsWithLandsat, storySide } from "./captions";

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
          creditLine([left.source, right.source], place),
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

describe("the credit", () => {
  it("names only the sources of the two pictures", () => {
    expect(creditLine(["spy", "sentinel"])).toBe("Pictures: USGS and Copernicus Sentinel, lined up by Dati, CC BY 4.0");
    expect(creditLine(["landsat", "sentinel"])).toBe("Pictures: USGS and Copernicus Sentinel, lined up by Dati, CC BY 4.0");
    expect(creditLine(["spy", "landsat"])).toBe("Pictures: USGS, lined up by Dati, CC BY 4.0");
  });

  it("names Landsat only for a place without a spy photo", () => {
    const [taal, cebu] = ["taal", "cebu"].map((id) => places.find((p) => p.id === id)!);
    expect(creditLine(["landsat", "sentinel"], cebu)).toBe(
      "Pictures: USGS Landsat and Copernicus Sentinel, lined up by Dati, CC BY 4.0",
    );
    expect(creditLine(["landsat", "landsat"], cebu)).toBe("Pictures: USGS Landsat, lined up by Dati, CC BY 4.0");
    expect(creditLine(["landsat", "sentinel"], taal)).toBe(creditLine(["landsat", "sentinel"]));
  });

  it("does not give the USGS a picture that it did not make", () => {
    const unknown = ["drone", "", null, "constructor"] as unknown as Stop["source"][];
    expect(creditLine([...unknown, "sentinel"])).toBe("Pictures: Copernicus Sentinel, lined up by Dati, CC BY 4.0");
    expect(creditLine(unknown)).toBe("");
    expect(creditLine([])).toBe("");
  });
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
