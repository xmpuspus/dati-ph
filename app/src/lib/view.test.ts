import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Mark, Place, Stop, Story } from "../types";
import { leftStops, readPair, shownMarks, year, type Pair } from "./address";
import {
  clampPan,
  coverScale,
  dateBox,
  frameRoom,
  homeView,
  lookOf,
  openAt,
  partsOf,
  placeLabel,
  placeSide,
  restSplit,
  toStage,
  uncover,
  zoomAt,
  type Look,
  type Rect,
  type Setting,
  type Size,
  type View,
} from "./view";

const image = { w: 1840, h: 1380 };
const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];

/** How wide each letter of the handwriting is, in hundredths of the text size. Measured in Chromium. */
const LETTERS: Record<string, number> = Object.fromEntries(
  Object.entries({
    ...{ 13: ",", 14: "1", 15: "Il", 17: "i", 29: "f", 31: "9", 32: "68O", 33: "0oy", 34: "u", 35: "7cr", 36: "H" },
    ...{ 38: "bhv", 39: "3akq", 40: "4 dns", 41: "EUgp", 42: "5CF", 43: "Net", 44: "LT", 47: "2", 49: "G" },
    ...{ 50: "ABWw", 51: "DP", 54: "S", 57: "Mm", 75: "R" },
  }).flatMap(([wide, letters]) => [...letters].map((c) => [c, Number(wide)])),
);
/** The size of a label with its padding, after its line breaks. */
const sizeIn = (look: Look) => (label: string) => {
  const font = (look.small ? 19 : 24) * look.big;
  const [space, room] = [0.4 * font, look.most - 16];
  let [lines, at] = [1, 0];
  for (const word of label.split(" ")) {
    const wide = ([...word].reduce((sum, c) => sum + LETTERS[c]!, 0) * font) / 100;
    if (at && at + space + wide > room) [lines, at] = [lines + 1, wide];
    else at += (at ? space : 0) + wide;
  }
  return { w: lines > 1 ? look.most : Math.round(at) + 16, h: lines * (look.small ? 20 : 25) + 3 };
};

describe("where the line comes to rest", () => {
  const stages = [
    { w: 844, h: 226 },
    { w: 390, h: 490 },
    { w: 704, h: 560 },
    { w: 1048, h: 730 },
    { w: 1528, h: 910 },
  ];

  // A story with its own resting point shows the old place, so its line can cover the first label of today.
  const usual = stories.filter((s) => !s.rest);

  it.each(usual.flatMap((s) => stages.map((stage) => ({ id: s.id, marks: s.marks.filter((m) => !m.on), stage }))))(
    "$id shows its first label on today's side in a $stage.w px stage",
    ({ marks, stage }) => {
      const view = homeView(marks, stage, image);
      const split = restSplit(marks, view, stage, image);
      const key = toStage(marks.find((m) => m.side === "now")!, view, stage, image);
      expect(split).toBeGreaterThanOrEqual(0.14);
      expect(split).toBeLessThanOrEqual(0.7);
      expect(key.x - split * stage.w).toBeGreaterThan(30);
      expect(key.x).toBeLessThan(stage.w - 30);
      expect(key.y).toBeGreaterThan(stage.h * 0.2);
      expect(key.y).toBeLessThan(stage.h * 0.8);
    },
  );

  it("ties each year's label to a picture that exists", () => {
    const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
    for (const s of stories) {
      const ids = places.find((p) => p.id === s.id)!.stops.map((p) => p.id);
      for (const m of s.marks) if (m.on) expect(ids).toContain(m.on);
      if (s.left) expect(ids.slice(1, -1)).toContain(s.left);
    }
  });

  const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
  const setting = (marks: Mark[], stage: Size, view: View): Setting<Mark> => {
    const look = lookOf(stage);
    const parts = { buttons: true, canFill: true, whole: false, strip: true };
    return { ...parts, notes: marks, stage, look, view, image, sizeOf: sizeIn(look) };
  };
  const phones = [
    { w: 390, h: 439 },
    { w: 393, h: 343 },
    { w: 320, h: 333 },
  ];
  const every = Array.from({ length: 101 }, (_, i) => i / 100);

  it("shows each picture that a visitor picks, with a label if any place of the line can show one", () => {
    const never = new Set<string>();
    for (const s of stories) {
      const place = places.find((p) => p.id === s.id)!;
      const usual = readPair("", place, s);
      const after = (stop: Stop) => place.stops.slice(place.stops.indexOf(stop) + 1);
      const pairs = leftStops(place, s).flatMap((left) => after(left).map((right) => ({ left, right })));
      // Each tap on a year, as PlacePage.tsx does it: an earlier year can bring the newest picture with it.
      const taps = new Map<string, { pair: Pair; sides: ("then" | "now")[] }>();
      for (const old of pairs)
        for (const pair of [
          ...after(old.left).map((right) => ({ left: old.left, right })),
          ...leftStops(place, s).map((left) => {
            return { left, right: after(left).includes(old.right) ? old.right : place.stops.at(-1)! };
          }),
        ]) {
          const sides: ("then" | "now")[] = [];
          if (pair.left !== old.left) sides.push("then");
          if (pair.right !== old.right) sides.push("now");
          if (sides.length) taps.set([pair.left.id, pair.right.id, ...sides].join(), { pair, sides });
        }
      for (const stage of [...stages, ...phones]) {
        const first = shownMarks(place, s, usual);
        const view = homeView(first, stage, image, s.rest);
        const rest = restSplit(first, view, stage, image, 0, s.rest);
        for (const { pair, sides } of taps.values()) {
          const set = setting(shownMarks(place, s, pair), stage, view);
          const shows = (side: "then" | "now", at: number) => placeSide(side, at, set).some((l) => l.text);
          for (const start of [rest, 0, 0.5, 1]) {
            const at = uncover(sides, start, set);
            const name = `${s.id} ${year(pair.left)} to ${year(pair.right)} at ${stage.w} by ${stage.h}, from ${start}`;
            for (const side of sides)
              if (!shows(side, at)) expect(side === "now" ? at <= 0.8 : at >= 0.2, name).toBe(true);
            // Two new pictures often have their labels on the same spot of the ground, and then only one can show.
            if (!sides.some((side) => shows(side, at))) {
              const free = every.filter((k) => sides.length === 1 || (k >= 0.2 && k <= 0.8));
              const possible = free.some((k) => sides.some((side) => shows(side, k)));
              expect(possible, `${name}: a label could show`).toBe(false);
              const picked = sides.map((side) => year(side === "now" ? pair.right : pair.left)).join(" and ");
              if (set.notes.some((m) => sides.includes(m.side))) never.add(`${s.id} ${picked}, ${stage.w} by ${stage.h}`);
            }
            // A line that hides nothing stays where the visitor left it.
            if (sides.every((side) => shows(side, start))) expect(at, name).toBe(start);
          }
        }
      }
    }
    // In these small or low viewers, a date box or a button covers the spot wherever the line stands. The line stays.
    expect([...never].sort()).toEqual([
      "davao 2000, 393 by 343",
      "davao 2000, 844 by 226",
      "kabacan 2003, 320 by 333",
      "kabacan 2003, 393 by 343",
      "pinatubo 1992, 844 by 226",
      "sanroque 2002, 844 by 226",
      "tagoloan 1982, 320 by 333",
      "tagoloan 2002, 320 by 333",
    ]);
  });

  it("does not count a label whose ring a date box covers", () => {
    const s = stories.find((x) => x.id === "davao")!;
    const place = places.find((p) => p.id === "davao")!;
    const stage = phones[0]!;
    const usual = readPair("", place, s);
    const view = homeView(shownMarks(place, s, usual), stage, image, s.rest);
    const set = setting(shownMarks(place, s, readPair("?from=1989&to=2000", place, s)), stage, view);
    expect(placeSide("now", 0.5, set).map((l) => l.text)).toEqual([null]);
    const at = uncover(["now"], 0.5, set);
    expect(placeSide("now", at, set)[0]!.text).not.toBeNull();
  });

  it("goes to the middle for a picture without a label that the line covers", () => {
    const stage = { w: 1000, h: 750 };
    const set = setting([], stage, homeView([], stage, image));
    expect(uncover(["now"], 0.9, set)).toBe(0.5);
    expect(uncover(["now"], 0.7, set)).toBe(0.7);
    expect(uncover(["then"], 0.1, set)).toBe(0.5);
    expect(uncover(["then"], 0.3, set)).toBe(0.3);
    expect(uncover(["then", "now"], 0, set)).toBe(0.5);
  });

  it("leaves room for the year of the old picture on a narrow stage", () => {
    const stage = { w: 320, h: 370 };
    for (const s of stories) {
      const marks = s.marks.filter((m) => !m.on);
      const line = restSplit(marks, homeView(marks, stage, image), stage, image) * stage.w;
      expect(line, s.id).toBeGreaterThanOrEqual(100);
    }
  });

  it("leaves room on both sides of the line when a frame asks for it", () => {
    for (const s of stories)
      for (const w of [320, 390, 640, 1200]) {
        const stage = { w, h: (w * 3) / 4 };
        const line = restSplit(s.marks, homeView(s.marks, stage, image), stage, image, 162) * w;
        expect(line, `${s.id} at ${w}`).toBeGreaterThanOrEqual(Math.min(162, w / 2) - 0.01);
        expect(w - line, `${s.id} at ${w}`).toBeGreaterThanOrEqual(Math.min(162, w / 2) - 0.01);
      }
  });

  it("shows the new islands of Manila in a small frame on another site", () => {
    const { marks } = stories.find((s) => s.id === "manila")!;
    const islands = marks.find((m) => m.label === "New islands")!;
    // The picture ends at the left edge of a 320 px frame, so about two thirds of the islands show there.
    for (const [w, clear] of [
      [320, 0],
      [390, 10],
      [420, 10],
    ] as const) {
      const stage = { w, h: 254 };
      const view = homeView(marks, stage, image);
      const line = restSplit(marks, view, stage, image, frameRoom(stage)) * w;
      expect(toStage(islands, view, stage, image).x, `${w} px`).toBeGreaterThan(line + clear);
      expect(line).toBeGreaterThanOrEqual(100);
    }
    expect(frameRoom({ w: 390, h: 440 })).toBe(160);
    expect(frameRoom({ w: 640, h: 440 })).toBe(194);
  });

  it("rests in the middle when there is no label", () => {
    const stage = { w: 1000, h: 750 };
    expect(restSplit([], homeView([], stage, image), stage, image)).toBe(0.5);
  });
});

describe("the layout of the viewer", () => {
  it("is small in a narrow or a short viewer, and large in every other one", () => {
    expect(lookOf({ w: 390, h: 440 })).toMatchObject({ small: true, short: false, ring: 23, rim: 12, foot: 38, big: 1 });
    expect(lookOf({ w: 932, h: 224 })).toMatchObject({ small: true, short: true, ring: 23, rim: 12, foot: 30 });
    for (const w of [600, 720, 834, 1048]) expect(lookOf({ w, h: 560 })).toMatchObject({ small: false, ring: 32, rim: 24, foot: 44 });
  });

  it("makes the text larger on a projector, and not on a phone", () => {
    expect(lookOf({ w: 1440, h: 900 }, true)).toMatchObject({ big: 1.5, ring: 48 });
    expect(lookOf({ w: 390, h: 844 }, true)).toMatchObject({ big: 1, ring: 23 });
  });

  const touching = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  it.each([
    [320, 200],
    [390, 440],
    [541, 420],
    [704, 560],
    [834, 560],
    [932, 224],
    [1048, 645],
  ])("keeps the dates, the handle and the buttons of a %i by %i viewer apart", (w, h) => {
    const stage = { w, h };
    for (let split = 0; split <= 1; split += 0.02) {
      const look = lookOf(stage);
      const { before, after, parts } = partsOf({ stage, split, look, buttons: true, canFill: true, whole: false, strip: true });
      if (before.on) expect(look.rim + before.w).toBeLessThanOrEqual(split * w);
      if (after.on) expect(look.rim + after.w).toBeLessThanOrEqual((1 - split) * w);
      const dates = parts.filter((p) => p.name === "date");
      const handle = parts.find((p) => p.name === "handle")!;
      const buttons = parts.filter((p) => p.name === "button");
      for (const d of dates) for (const other of [handle, ...buttons]) expect(touching(d, other), `date at ${split}`).toBe(false);
      for (const b of buttons) expect(touching(b, handle), `button at ${split}`).toBe(false);
      if (dates.length > 1) expect(touching(dates[0]!, dates[1]!)).toBe(false);
    }
  });

  it("puts the words beside the handle on the old photo, and on the other side without room", () => {
    const stage = { w: 390, h: 440 };
    const at = (split: number) => {
      const shown = { stage, split, look: lookOf(stage), buttons: true, canFill: true, whole: false, strip: true };
      return partsOf({ ...shown, hint: true }).parts.find((p) => p.name === "hint")!;
    };
    expect(at(0.33).x + at(0.33).w).toBeLessThan(0.33 * 390);
    expect(at(0.33).x).toBeGreaterThanOrEqual(0);
    expect(at(0.2).x).toBeGreaterThan(0.2 * 390);
  });

  it("shows the date only where it has room", () => {
    const look = lookOf({ w: 390, h: 440 });
    expect(dateBox(80, { w: 390, h: 440 }, look)).toMatchObject({ on: false });
    expect(dateBox(120, { w: 390, h: 440 }, look)).toMatchObject({ on: true, full: false });
    expect(dateBox(200, { w: 390, h: 440 }, look)).toMatchObject({ on: true, full: true });
  });
});

describe("a story with its own resting point", () => {
  const image = { w: 1840, h: 1380 };
  const resting = stories.filter((s) => s.rest);
  const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];

  it("covers the ten stories whose old place was out of sight", () => {
    expect(resting.map((s) => s.id).sort()).toEqual(
      "cagayandeoro cebu davao gensan kawit pulangi subic tacloban tagoloan tuguegarao".split(" "),
    );
  });

  it("rests in the middle of a phone", () => {
    for (const s of resting)
      for (const stage of [
        { w: 390, h: 439 },
        { w: 320, h: 333 },
      ]) {
        const at = restSplit(s.marks, homeView(s.marks, stage, image, s.rest), stage, image, 0, s.rest);
        // Close to the edge of its picture, a small phone can miss the middle by a little.
        expect(Math.abs(at - 0.5), `${s.id} at ${stage.w}`).toBeLessThan(0.03);
      }
  });

  /** The first view of a story in a window, with and without the button for full screen. */
  const first = (s: Story, stage: Size, canFill: boolean) => {
    const place = places.find((p) => p.id === s.id)!;
    const look = lookOf(stage);
    const notes = shownMarks(place, s, readPair("", place, s));
    const parts = { buttons: true, canFill, whole: false, strip: true };
    const set = { ...parts, notes, stage, look, image, sizeOf: sizeIn(look), view: { x: 0, y: 0, zoom: 1 } };
    const usual = homeView(notes, stage, image, s.rest);
    const at = openAt(set, s.rest!);
    const shows = (side: "then" | "now") => placeSide(side, at.split, { ...set, view: at.view }).filter((l) => l.text).length;
    return { ...at, shows, usual, line: restSplit(notes, usual, stage, image, 0, s.rest) };
  };
  /** The photo takes 52% of the height of a phone window, and at least 200 px. See index.css. */
  const photo = (w: number, h: number) => ({ w, h: Math.max(200, Math.min(0.52 * h, 560)) });

  it.each([
    [393, 659],
    [360, 640],
    [375, 553],
    [412, 732],
    [390, 844],
  ])("shows an old label in all ten stories in a phone window of %i by %i", (w, h) => {
    for (const canFill of [true, false])
      for (const s of resting) {
        const { shows, split } = first(s, photo(w, h), canFill);
        expect(shows("then"), `${s.id}, full screen ${canFill}`).toBeGreaterThan(0);
        // Both photos stay in sight.
        expect(split, s.id).toBeGreaterThan(0.3);
        expect(split, s.id).toBeLessThanOrEqual(0.7);
      }
  });

  it("shows an old label in all ten stories in every height of a phone window", () => {
    const hidden: string[] = [];
    for (const w of [360, 375, 393, 412, 430])
      for (let h = 553; h < 960; h += 7)
        for (const s of resting) if (!first(s, photo(w, h), true).shows("then")) hidden.push(`${s.id} at ${w} by ${h}`);
    expect(hidden).toEqual([]);
  });

  it("moves the photo and the line only where the old label would hide", () => {
    for (const stage of [photo(390, 844), photo(834, 1194), { w: 1048, h: 645 }, { w: 1528, h: 825 }])
      for (const s of resting) {
        const { view, split, usual, line } = first(s, stage, true);
        expect({ view, split }, `${s.id} at ${stage.w}`).toEqual({ view: usual, split: line });
      }
  });

  it("stands on the same spot of the ground in a wide viewer", () => {
    for (const s of resting) {
      const stage = { w: 1048, h: 645 };
      const view = homeView(s.marks, stage, image, s.rest);
      const x = restSplit(s.marks, view, stage, image, 0, s.rest) * stage.w;
      expect(x, s.id).toBeCloseTo(toStage({ x: s.rest!, y: 0 }, view, stage, image).x, 1);
    }
  });

  it("shows a label of the old picture beside the line of a laptop", () => {
    for (const s of resting) {
      const stage = { w: 1048, h: 645 };
      const view = homeView(s.marks, stage, image, s.rest);
      const x = restSplit(s.marks, view, stage, image, 0, s.rest) * stage.w;
      const old = s.marks.filter((m) => m.side === "then" && (m.on ?? undefined) === s.left);
      expect(old.some((m) => toStage(m, view, stage, image).x < x - 24), s.id).toBe(true);
    }
  });
});

describe("where the text of a label goes", () => {
  const stage = { w: 390, h: 490 };
  const text = { w: 120, h: 24 };
  const area = { from: 100, to: 390, stage, ring: 23, blocked: [] };

  it("goes to the right of its ring when there is room", () => {
    expect(placeLabel({ x: 150, y: 200 }, text, area)).toEqual({ x: 179, y: 188, side: 0 });
  });

  it("stays on the side where it was while the text still fits there", () => {
    const p = { x: 235, y: 200 };
    const wide = { ...area, from: 60 };
    expect(placeLabel(p, text, wide)!.side).toBe(0);
    expect(placeLabel(p, text, wide, 1)!.side).toBe(1);
    expect(placeLabel(p, text, { ...wide, from: 120 }, 1)!.side).toBe(0);
  });

  it("goes to the left when the right side is too narrow", () => {
    expect(placeLabel({ x: 330, y: 200 }, text, area)!.x).toBe(330 - 23 - 6 - 120);
  });

  it("goes below, then above, when neither side has room", () => {
    const narrow = { ...area, from: 180 };
    const below = placeLabel({ x: 280, y: 200 }, text, narrow)!;
    expect(below.y).toBeGreaterThan(200 + 23);
    expect(below.x).toBeGreaterThanOrEqual(184);
    expect(below.x + text.w).toBeLessThanOrEqual(386);
    expect(placeLabel({ x: 280, y: 440 }, text, narrow)!.y).toBeLessThan(440 - 23);
  });

  it("stays clear of the buttons", () => {
    const zoom = { x: 334, y: 364, w: 44, h: 88 };
    const at = placeLabel({ x: 200, y: 400 }, { w: 130, h: 24 }, { ...area, blocked: [zoom] })!;
    const over = at.x < zoom.x + zoom.w && at.x + 130 > zoom.x && at.y < zoom.y + zoom.h && at.y + 24 > zoom.y;
    expect(over).toBe(false);
  });

  it("gives up when the photo's part is narrower than the text", () => {
    expect(placeLabel({ x: 340, y: 200 }, text, { ...area, from: 300 })).toBeNull();
  });
});

describe("the picture always fills the stage", () => {
  it("scales by the longer need", () => {
    expect(coverScale({ w: 1840, h: 690 }, image)).toBe(1);
    expect(coverScale({ w: 390, h: 690 }, image)).toBe(0.5);
  });

  it("never leaves a gap at an edge", () => {
    const stage = { w: 390, h: 690 };
    const far = clampPan({ x: 5000, y: 5000, zoom: 1 }, stage, image);
    expect(toStage({ x: 0, y: 0 }, far, stage, image).x).toBeCloseTo(0);
    const other = clampPan({ x: -5000, y: -5000, zoom: 1 }, stage, image);
    expect(toStage({ x: image.w, y: image.h }, other, stage, image).x).toBeCloseTo(stage.w);
    expect(toStage({ x: image.w, y: image.h }, other, stage, image).y).toBeCloseTo(stage.h);
  });

  it("keeps the point under the pointer still while zooming", () => {
    const stage = { w: 1200, h: 800 };
    const start = clampPan({ x: 0, y: 0, zoom: 1.5 }, stage, image);
    const mark = { x: 900, y: 700 };
    const at = toStage(mark, start, stage, image);
    const after = zoomAt(start, 2.4, at, stage, image);
    expect(toStage(mark, after, stage, image).x).toBeCloseTo(at.x, 3);
    expect(toStage(mark, after, stage, image).y).toBeCloseTo(at.y, 3);
  });

  it("limits the zoom", () => {
    const stage = { w: 1200, h: 800 };
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, 99, { x: 0, y: 0 }, stage, image).zoom).toBe(5);
    expect(zoomAt({ x: 0, y: 0, zoom: 1 }, 0.1, { x: 0, y: 0 }, stage, image).zoom).toBe(1);
  });
});
