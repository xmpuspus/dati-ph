export type Size = { w: number; h: number };
export type Point = { x: number; y: number };
/** x and y move the picture's centre away from the stage's centre, in screen pixels. */
export type View = { x: number; y: number; zoom: number };

export const MAX_ZOOM = 5;

export function coverScale(stage: Size, image: Size): number {
  return Math.max(stage.w / image.w, stage.h / image.h);
}

export function clampPan(v: View, stage: Size, image: Size): View {
  const s = coverScale(stage, image) * v.zoom;
  const roomX = Math.max(0, (image.w * s - stage.w) / 2);
  const roomY = Math.max(0, (image.h * s - stage.h) / 2);
  return {
    zoom: v.zoom,
    x: Math.min(roomX, Math.max(-roomX, v.x)),
    y: Math.min(roomY, Math.max(-roomY, v.y)),
  };
}

export function toStage(p: Point, v: View, stage: Size, image: Size): Point {
  const s = coverScale(stage, image) * v.zoom;
  return {
    x: stage.w / 2 + v.x + (p.x - image.w / 2) * s,
    y: stage.h / 2 + v.y + (p.y - image.h / 2) * s,
  };
}

/**
 * The layout of the viewer. Viewer.css reads ring, rim, foot, big and most as variables, and small and short as
 * classes, so the two files can't disagree.
 */
export type Look = {
  /** Less room: small text, small rings and small margins. */
  small: boolean;
  /** So low that the zoom buttons stand side by side. */
  short: boolean;
  /** The small copies of the photos are sharp enough. */
  light: boolean;
  big: number;
  /** Half the width of a ring. */
  ring: number;
  /** How close to the line or to the border the middle of a ring can stand. The rest of the ring is cut off there. */
  near: number;
  /** The space between a part and the edge of the viewer. */
  rim: number;
  /** The space under the buttons. The film strip stands there. */
  foot: number;
  /** The widest label. */
  most: number;
};

export function lookOf(stage: Size, whole = false): Look {
  const short = stage.h < 330;
  const small = stage.w < 600 || short;
  // Text on a projector is one and a half times as large. A phone stays in the hand.
  const big = whole && !small ? 1.5 : 1;
  const ring = small ? 23 : 32 * big;
  return {
    small,
    short,
    light: stage.w < 700 || short,
    big,
    ring,
    near: ring * 0.7,
    rim: small ? 12 : 24,
    foot: short ? 30 : small ? 38 : 44,
    most: small ? Math.min(240, Math.max(128, stage.w * 0.26)) : 240 * big,
  };
}

/** The room of a date box in both text sizes: the year alone, "30 September 2026", and the camera with the date. */
const DATES = {
  small: { year: 76, date: 140, line: 205, high: [40, 56, 72] },
  large: { year: 90, date: 162, line: 235, high: [46, 66, 86] },
} as const;
const datesOf = (look: Look) => (look.small ? DATES.small : DATES.large);

/** The handle is 48 px wide, and labels keep 2 px away from it. */
const HANDLE = 52;
/** In a low viewer a tall date box can meet the handle, so it ends before the handle begins. */
const beside = (look: Look) => (look.short ? HANDLE / 2 - 4 : 0);

/** The room that a side needs for its year, or for its whole date. */
const yearRoom = (look: Look) => datesOf(look).year * look.big + look.rim + 12;
const dateRoom = (look: Look) => datesOf(look).date * look.big + look.rim + 8 + beside(look);

export type DateBox = { w: number; h: number; full: boolean; on: boolean };

/** Each date box stays on its own side of the line. With less room it shows only the year, and then it goes. */
export function dateBox(side: number, stage: Size, look: Look): DateBox {
  const { year, date, line, high } = datesOf(look);
  const { big, rim, small } = look;
  const room = side - rim - 8;
  if (room - beside(look) < date * big) return { w: year * big, h: high[0] * big, full: false, on: room >= year * big };
  const w = Math.min(small ? Math.max(stage.w * 0.34, date) : 260 * big, room - beside(look));
  return { w, h: high[w < line * big ? 2 : 1] * big, full: true, on: true };
}

export type Part = Rect & { name: "button" | "handle" | "hint" | "date" | "strip" };
type Shown = {
  stage: Size;
  /** Where the line stands, from 0 to 1. */
  split: number;
  look: Look;
  /** The buttons for zoom and for full screen. */
  buttons: boolean;
  canFill: boolean;
  whole: boolean;
  /** The film strip along the bottom edge of a story picture. */
  strip: boolean;
  /** The words beside the handle. */
  hint?: boolean;
};

/** The width of the words beside the handle. They stand on the old photo if it has room, so that they hide no change. */
const HINT = 92;
export const hintBefore = (x: number) => x >= HINT + 30;

/** The two date boxes, and the parts that a label must not cover. */
export function partsOf({ stage, split, look, buttons, canFill, whole, strip, hint }: Shown) {
  const { rim, foot, short } = look;
  const x = split * stage.w;
  const [before, after] = [dateBox(x, stage, look), dateBox(stage.w - x, stage, look)];
  const zoom = short ? { w: 88, h: 44 } : { w: 44, h: 88 };
  const all: (Part | false)[] = [
    buttons && { name: "button", x: stage.w - rim - zoom.w, y: stage.h - foot - zoom.h, ...zoom },
    canFill && { name: "button", x: rim, y: stage.h - foot - 40, w: whole ? 160 : 104, h: 40 },
    { name: "handle", x: x - HANDLE / 2, y: (stage.h - HANDLE) / 2, w: HANDLE, h: HANDLE },
    !!hint && { name: "hint", x: hintBefore(x) ? x - 30 - HINT : x + 30, y: stage.h / 2 - 18, w: HINT, h: 36 },
    before.on && { name: "date", x: rim, y: rim, w: before.w, h: before.h },
    after.on && { name: "date", x: stage.w - rim - after.w, y: rim, w: after.w, h: after.h },
    strip && { name: "strip", x: 0, y: stage.h - 26, w: stage.w, h: 26 },
  ];
  return { before, after, parts: all.filter((p) => p !== false) };
}

/** A ring under a part of the viewer points at nothing that a visitor can see. */
export const isCovered = (p: Point, ring: number, parts: Rect[]) =>
  parts.some((c) => {
    const wide = Math.min(p.x + ring, c.x + c.w) - Math.max(p.x - ring, c.x);
    const high = Math.min(p.y + ring, c.y + c.h) - Math.max(p.y - ring, c.y);
    return wide > 0 && high > 0 && wide * high > 0.2 * (2 * ring) ** 2;
  });

type Note = Point & { side: "then" | "now" };

/**
 * A small stage crops the picture. This start position keeps the first label of today's picture in sight.
 * A story with its own resting point keeps that point in the middle.
 */
export function homeView(notes: Note[], stage: Size, image: Size, rest?: number): View {
  const key = notes.find((n) => n.side === "now");
  if (!key) return { x: 0, y: 0, zoom: 1 };
  const s = coverScale(stage, image);
  const down = (key.y - image.h / 2) * s;
  // Move up or down only as far as the label needs.
  const reach = stage.h * 0.2;
  const y = Math.min(reach, Math.max(-reach, down)) - down;
  if (rest === undefined) return clampPan({ x: stage.w * 0.04 - (key.x - image.w / 2) * s, y, zoom: 1 }, stage, image);
  // The old place and the new one both count here, so the middle of all labels stands in the middle if they fit.
  const ys = notes.map((n) => n.y);
  const [top, low] = [Math.min(...ys), Math.max(...ys)];
  const fit = (low - top) * s < stage.h * 0.75;
  const between = (image.h / 2 - (top + low) / 2) * s;
  return clampPan({ x: (image.w / 2 - rest) * s, y: fit ? between : y, zoom: 1 }, stage, image);
}

/**
 * Stops the line just left of today's labels, so that the change shows before anyone touches it.
 * `room` is the width in pixels that each side keeps. A frame needs it for its two date boxes.
 * `rest` is the x of a story's own resting point in the picture. The old place shows left of it.
 */
export function restSplit(notes: Note[], v: View, stage: Size, image: Size, room = 0, rest?: number): number {
  const xs = notes
    .filter((n) => n.side === "now")
    .map((n) => toStage(n, v, stage, image).x)
    .filter((x) => x > 0 && x < stage.w);
  if (!xs.length && rest === undefined) return 0.5;
  // The old picture keeps at least the room for its year.
  const least = Math.max(0.14, Math.min(0.5, Math.max(room, yearRoom(lookOf(stage))) / stage.w));
  const most = room ? Math.min(0.7, Math.max(0.5, 1 - room / stage.w)) : 0.7;
  const x = rest === undefined ? Math.min(...xs) - 56 : toStage({ x: rest, y: 0 }, v, stage, image).x;
  return Math.min(most, Math.max(least, x / stage.w));
}

/** Everything that decides which labels show, except the place of the line. */
export type Setting<T extends Note & { label: string }> = Omit<Shown, "split"> & {
  notes: T[];
  view: View;
  image: Size;
  /** The size of a label's text, or nothing while the page does not know it. */
  sizeOf: (label: string) => Size | undefined;
};

/**
 * Where the ring of each label on one side stands, and its text beside it. The text is null when the line, a date box,
 * a button or another label takes its room. `prefer` holds the side of its ring that each text had last.
 */
export function placeSide<T extends Note & { label: string }>(
  side: Note["side"],
  split: number,
  set: Setting<T>,
  prefer: Record<string, number> = {},
) {
  const { notes, view, image, stage, sizeOf } = set;
  const { ring, near } = set.look;
  const { parts } = partsOf({ ...set, split });
  const [from, to] = side === "then" ? [0, split * stage.w] : [split * stage.w, stage.w];
  const rings = notes
    .filter((n) => n.side === side)
    .map((note) => ({ note, p: toStage(note, view, stage, image) }))
    .map(({ note, p }) => ({ note, p, seen: p.x > from + near && p.x < to - near && !isCovered(p, ring, parts) }));
  const taken: Rect[] = [...parts];
  return rings.map(({ note, p, seen }) => {
    const size = sizeOf(note.label);
    const others = rings
      .filter((r) => r.seen && r.note !== note)
      .map((r) => ({ x: r.p.x - ring, y: r.p.y - ring, w: 2 * ring, h: 2 * ring }));
    const area = { from, to, stage, ring, blocked: [...taken, ...others] };
    const text = seen && size ? placeLabel(p, size, area, prefer[note.label]) : null;
    if (text) taken.push({ ...text, ...size! });
    return { note, p, text };
  });
}

/**
 * Where the line goes when a visitor picks another picture for one side or for both. It stays if each new picture shows
 * a label, and else it moves to a place where they do, first beside a label. A picture whose labels can't show, or that
 * has none, must only be in sight.
 */
export function uncover<T extends Note & { label: string }>(
  sides: Note["side"][],
  split: number,
  set: Setting<T>,
): number {
  const { notes, view, image, stage } = set;
  const pixels = Array.from({ length: Math.floor(stage.w) + 1 }, (_, x) => x / stage.w);
  const labelled = (side: Note["side"], at: number) => placeSide(side, at, set).some((l) => l.text);
  const inSight = (side: Note["side"], at: number) => (side === "now" ? at <= 0.8 : at >= 0.2);
  const needs = sides.map((side) => {
    const wants = labelled(side, split) || pixels.some((at) => labelled(side, at)) ? labelled : inSight;
    return (at: number) => wants(side, at);
  });
  const good = (at: number) => needs.every((need) => need(at));
  if (good(split)) return split;
  const beside = notes
    .filter((n) => sides.includes(n.side))
    .map((n) => (toStage(n, view, stage, image).x + (n.side === "now" ? -56 : 56)) / stage.w)
    .filter((at) => at >= 0 && at <= 1);
  const near = pixels.sort((a, b) => Math.abs(a - split) - Math.abs(b - split));
  const all = [...beside, 0.5, ...near];
  // Two pictures can want two places. Then both stay in sight, with the label of one of them if that is possible.
  const seen = all.filter((at) => sides.every((side) => inSight(side, at)));
  return all.find(good) ?? seen.find((at) => needs.some((need) => need(at))) ?? 0.5;
}

/**
 * The room that each side of a frame on another site keeps, so that both dates show. The line never rests in the outer
 * quarter. A frame that is narrow and low keeps room for the year only, because the change needs the rest.
 */
export function frameRoom(stage: Size): number {
  const look = lookOf(stage);
  return Math.max(look.short && stage.w < 600 ? yearRoom(look) : dateRoom(look), stage.w * 0.26);
}

export type Rect = Point & Size;
type Area = { from: number; to: number; stage: Size; ring: number; blocked: Rect[] };

/**
 * Finds a place for a label's text beside, below or above its ring.
 * The text stays inside its own photo and clear of the buttons. Null means that no place fits.
 * Give the side it had before as `prefer`, so that the text does not jump while the line moves.
 */
export function placeLabel(
  p: Point,
  text: Size,
  { from, to, stage, ring, blocked }: Area,
  prefer = 0,
): (Point & { side: number }) | null {
  const gap = ring + 6;
  const middle = Math.min(to - 4 - text.w, Math.max(from + 4, p.x - text.w / 2));
  const tries = [
    { x: p.x + gap, y: p.y - text.h / 2 },
    { x: p.x - gap - text.w, y: p.y - text.h / 2 },
    { x: middle, y: p.y + gap },
    { x: middle, y: p.y - gap - text.h },
  ];
  const fits = (a: Point) =>
    a.x >= from + 4 &&
    a.x + text.w <= to - 4 &&
    a.y >= 4 &&
    a.y + text.h <= stage.h - 30 &&
    !blocked.some((b) => a.x < b.x + b.w && a.x + text.w > b.x && a.y < b.y + b.h && a.y + text.h > b.y);
  const side = [prefer, 0, 1, 2, 3].find((i) => fits(tries[i]!));
  return side === undefined ? null : { ...tries[side]!, side };
}

export function zoomAt(v: View, zoom: number, at: Point, stage: Size, image: Size): View {
  const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const k = next / v.zoom;
  const cx = at.x - stage.w / 2;
  const cy = at.y - stage.h / 2;
  return clampPan({ zoom: next, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }, stage, image);
}
