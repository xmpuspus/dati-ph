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

type Note = Point & { side: "then" | "now" };

/** A small stage crops the picture. This start position keeps the first label of today's picture in sight. */
export function homeView(notes: Note[], stage: Size, image: Size): View {
  const key = notes.find((n) => n.side === "now");
  if (!key) return { x: 0, y: 0, zoom: 1 };
  const s = coverScale(stage, image);
  const down = (key.y - image.h / 2) * s;
  // Move up or down only as far as the label needs.
  const reach = stage.h * 0.2;
  const y = Math.min(reach, Math.max(-reach, down)) - down;
  return clampPan({ x: stage.w * 0.04 - (key.x - image.w / 2) * s, y, zoom: 1 }, stage, image);
}

/**
 * Stops the line just left of today's labels, so that the change shows before anyone touches it.
 * `room` is the width in pixels that each side keeps. A frame needs it for its two date boxes.
 */
export function restSplit(notes: Note[], v: View, stage: Size, image: Size, room = 0): number {
  const xs = notes
    .filter((n) => n.side === "now")
    .map((n) => toStage(n, v, stage, image).x)
    .filter((x) => x > 0 && x < stage.w);
  if (!xs.length) return 0.5;
  // A narrow stage still needs room for the year of the old picture.
  const least = Math.max(0.14, Math.min(0.5, Math.max(room, stage.w < 700 ? 100 : 0) / stage.w));
  const most = room ? Math.min(0.7, Math.max(0.5, 1 - room / stage.w)) : 0.7;
  return Math.min(most, Math.max(least, (Math.min(...xs) - 56) / stage.w));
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
