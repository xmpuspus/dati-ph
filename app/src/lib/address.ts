import type { Mark, Place, Stop, Story } from "../types";

/** "embed" and "embed-map" are the pages that stand in a frame on another site. */
type Kind = "story" | "stories" | "embed" | "embed-map" | "map" | "saan-ito" | "about" | "missing";
export type Page = { kind: Kind; id: string };

/** Reads which page an address asks for. Only the data can tell whether the place with this id exists. */
export function pageOf(pathname: string): Page {
  const [first = "", id = "", ...rest] = pathname.replace(/^\/|\/$/g, "").split("/");
  if (first === "map" && !rest.length) return { kind: "map", id };
  if (first === "embed" && id === "map" && rest.length === 1 && rest[0]) return { kind: "embed-map", id: rest[0] };
  if (first === "embed" && id && id !== "map" && !rest.length) return { kind: "embed", id };
  if (first === "embed" || id || rest.length) return { kind: "missing", id: "" };
  if (first === "saan-ito" || first === "about" || first === "stories") return { kind: first, id: "" };
  return { kind: "story", id: first };
}

export type Pair = { left: Stop; right: Stop };

export const year = (s: Pick<Stop, "date">) => s.date.slice(0, 4);

/** The pictures that can stand on the left: the oldest one, and the one that the story opens with. */
export const leftStops = (place: Place, story: Story) => place.stops.filter((s, i) => i === 0 || s.id === story.left);

const usualPair = (place: Place, story: Story): Pair => ({
  left: place.stops.find((s) => s.id === story.left) ?? place.stops[0]!,
  right: place.stops.at(-1)!,
});

/** Reads the years from an address such as ?from=1984&to=1995. A pair that the page cannot show gives the usual one. */
export function readPair(query: string, place: Place, story: Story): Pair {
  const usual = usualPair(place, story);
  const asked = new URLSearchParams(query);
  const pick = (name: string, stops: Stop[], other: Stop) =>
    asked.has(name) ? stops.find((s) => year(s) === asked.get(name)) : other;
  const left = pick("from", leftStops(place, story), usual.left);
  const right = pick("to", place.stops, usual.right);
  return left && right && place.stops.indexOf(left) < place.stops.indexOf(right) ? { left, right } : usual;
}

/** The labels of the two pictures on the screen. A label without `on` belongs to the oldest or the newest picture. */
export function shownMarks(place: Place, story: Story, { left, right }: Pair): Mark[] {
  const first = place.stops[0]!;
  const last = place.stops[place.stops.length - 1]!;
  return story.marks.filter((m) => (m.side === "then" ? (m.on ?? first.id) === left.id : (m.on ?? last.id) === right.id));
}

/** Writes both years. A link that leaves the site needs them, because the usual pair can change later. */
export const yearsQuery = ({ left, right }: Pair) => `?from=${year(left)}&to=${year(right)}`;

/** Writes the years for the address of a story. The usual pair needs none. */
export function pairQuery(pair: Pair, place: Place, story: Story): string {
  const usual = usualPair(place, story);
  return pair.left === usual.left && pair.right === usual.right ? "" : yearsQuery(pair);
}
