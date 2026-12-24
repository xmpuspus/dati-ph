import type { Place, Side, Stop } from "../types";
import { year, type Pair } from "./address";
import type { Entry } from "./atlas";
import { longDate } from "./dates";

type Camera = Stop["source"];

export const KIND: Record<Camera, string> = {
  spy: "Spy satellite",
  landsat: "Landsat",
  sentinel: "Sentinel-2",
};

export const taken = (camera: Camera, date: string) => `${KIND[camera]}, ${longDate(date)}`;

/** The newest picture counts as today. */
const yearOrToday = (stop: Stop, place: Place) => (stop === place.stops.at(-1) ? "today" : year(stop));

/** The first sentence that a visitor reads on the site: what it shows, and what to do. */
export function homeLine({ left, right }: Pair, place: Place): string {
  const old = left.source === "spy" ? "US spy satellite photo" : "satellite picture";
  return `Drag the yellow line to compare a ${old} of the Philippines from ${year(left)} with ${yearOrToday(right, place)}.`;
}

/** Says what the two pictures of a story are, and what to do with them. */
export function introLine({ left, right }: Pair, place: Place): string {
  if (!left || !right) return "";
  if (left.source === "spy")
    return `US spy satellite photo from ${year(left)}. Drag the line to see ${yearOrToday(right, place)}.`;
  const spy = place.stops.find((s) => s.source === "spy");
  if (!spy) return `${sourceLine({ left, right })} Drag the line to see what changed.`;
  const pick = `Pick ${year(spy)} for the spy satellite photo.`;
  return `Satellite pictures from ${year(left)} and ${year(right)}. Drag the line to compare. ${pick}`;
}

/** Names the kind of the left picture of a place without a spy photo. */
export const sourceLine = ({ left, right }: Pair) =>
  `Satellite pictures from ${year(left)} (${KIND[left.source]}) and ${year(right)}.`;

/** Tells whether the oldest picture of a place is from Landsat, because the place has no spy photo. */
export const startsWithLandsat = (place?: Place) => place?.stops[0]?.source === "landsat";

/**
 * Names only the sources of the pictures on the screen. The USGS publishes the spy photos and Landsat.
 * A place without a spy photo names Landsat too, because the other places have a spy photo there.
 * Copernicus asks for its sentence word for word, with the year of the picture.
 */
export function creditLine(pictures: readonly Pick<Stop, "source" | "date">[], place?: Place): string {
  const usgs = pictures.some((p) => p.source === "spy" || p.source === "landsat");
  const years = [...new Set(pictures.filter((p) => p.source === "sentinel").map(year))].sort();
  const makers = [
    usgs && `Pictures: ${startsWithLandsat(place) ? "USGS Landsat" : "USGS"}.`,
    years.length > 0 && `Contains modified Copernicus Sentinel data ${years.join(" and ")}.`,
  ].filter(Boolean);
  return makers.length ? `${makers.join(" ")} Lined up by Dati, CC BY 4.0.` : "";
}

export const entryName = (e: Entry) => `${e.name}, ${e.province}`;

/** The two pictures of a map place, with what creditLine needs to know about them. */
export const entryPictures = (e: Entry) =>
  [
    { source: "spy", date: e.date },
    { source: "sentinel", date: e.today.date },
  ] as const;

/** The two pictures of a map place, ready for the viewer. */
export function entrySides(e: Entry): [Side, Side] {
  const [then, now] = entryPictures(e);
  const side = (src: string, { source, date }: Pick<Stop, "source" | "date">): Side => ({
    src,
    label: date.slice(0, 4),
    detail: taken(source, date),
    alt: `${entryName(e)} from space on ${longDate(date)}`,
  });
  return [side(e.then, then), side(e.now, now)];
}

/** One picture of a story, ready for the viewer. */
export function storySide(place: Place, stop: Stop): Side {
  const src = `/scenes/${place.id}/${stop.file}`;
  return {
    src,
    small: src.replace(/\.webp$/, "-m.webp"),
    thumb: stop === place.stops[0] ? `/scenes/${place.id}/thumb.webp` : undefined,
    label: year(stop),
    detail: taken(stop.source, stop.date),
    alt: `${place.name} from space on ${longDate(stop.date)}`,
  };
}
