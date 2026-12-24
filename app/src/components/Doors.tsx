import { follow } from "../lib/input";

/** The number of places on the map. vite.config.ts reads it from the data. */
declare const MAP_PLACES: number;

/** On the first page only: the two other things that a visitor can do on this site. */
export function Doors({ go }: { go: (to: string) => void }) {
  const door = (to: string, name: string, more: string) => (
    <a href={to} onClick={follow(() => go(to))}>
      <b>{name}</b> <span>{more}</span>
    </a>
  );
  return (
    <div className="doors">
      {door("/map", "Find your town", `${MAP_PLACES} places on the map`)}
      {door("/saan-ito", "Guess today's photo", "A new photo every day")}
    </div>
  );
}
