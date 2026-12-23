import type { Place, Side, Stop } from "../types";
import { year, type Pair } from "./address";
import { longDate } from "./dates";

type Camera = Stop["source"];

export const KIND: Record<Camera, string> = {
  spy: "Spy satellite",
  landsat: "Landsat",
  sentinel: "Sentinel-2",
};

export const taken = (camera: Camera, date: string) => `${KIND[camera]}, ${longDate(date)}`;

/** Says what the two pictures of a story are, and what to do with them. */
export function introLine({ left, right }: Pair, place: Place): string {
  if (!left || !right) return "";
  if (left.source === "spy") {
    const end = right === place.stops.at(-1) ? "today" : year(right);
    return `US spy satellite photo from ${year(left)}. Drag the line to see ${end}.`;
  }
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
 */
export function creditLine(cameras: Camera[], place?: Place): string {
  const usgs = cameras.some((c) => c === "spy" || c === "landsat") && (startsWithLandsat(place) ? "USGS Landsat" : "USGS");
  const copernicus = cameras.includes("sentinel") && "Copernicus Sentinel";
  const makers = [usgs, copernicus].filter(Boolean).join(" and ");
  return makers && `Pictures: ${makers}, lined up by Dati, CC BY 4.0`;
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
