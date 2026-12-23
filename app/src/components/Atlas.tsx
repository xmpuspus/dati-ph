import { useEffect, useState } from "react";
import { byProvince, find, nearby, type Entry } from "../lib/atlas";
import { longDate } from "../lib/dates";
import { distanceKm } from "../lib/game";
import type { Shapes } from "../lib/map";
import type { Place, Story } from "../types";
import { PhMap, usePhMap, type Tap } from "./PhMap";
import { Viewer } from "./Viewer";

type Props = {
  entries: Entry[];
  shapes: Shapes;
  places: Place[];
  stories: Story[];
  id: string;
  go: (to: string) => void;
};

const IMAGE = { w: 1200, h: 900 };
/** San Roque Dam, and Mount Pinatubo on the day when the dam is the puzzle. */
const START = ["g017", "g004"];

const centre = (p: Place) => ({
  lon: p.corners.reduce((sum, c) => sum + c[0], 0) / p.corners.length,
  lat: p.corners.reduce((sum, c) => sum + c[1], 0) / p.corners.length,
});

export function Atlas({ entries: all, shapes, places, stories, id, go }: Props) {
  const start = START.flatMap((g) => all.find((e) => e.game === g) ?? [])[0];
  const here = all.find((e) => e.id === id) ?? start ?? all[0]!;
  const [query, setQuery] = useState("");
  const map = usePhMap(shapes, 12);
  const { zoom, at } = map;

  // A place from a link or from the list can be outside the part that the map shows.
  useEffect(() => {
    if (id) map.show(here, Math.max(zoom.k, 3));
    else map.whole();
    // Only a new place moves the map. A visitor's own zoom must stay.
  }, [here.id, !id]);

  const open = (e: Entry) => go(`/map/${e.id}`);
  // A place from the map or from "Nearby" is often outside the search, so an old search must not hide its dot.
  const openFresh = (e: Entry) => {
    setQuery("");
    open(e);
  };
  const link = (e: Entry, text = e.name, follow = open) => (
    <a
      href={`/map/${e.id}`}
      aria-current={e.id === here.id ? "true" : undefined}
      onClick={(ev) => {
        if (ev.metaKey || ev.ctrlKey) return;
        ev.preventDefault();
        follow(e);
      }}
    >
      {text}
    </a>
  );

  const tap = ({ point, touch }: Tap) => {
    const near = all
      .map((e) => {
        const [x, y] = at(e);
        return { e, gap: Math.hypot(x - point[0], y - point[1]) * zoom.k };
      })
      .sort((a, b) => a.gap - b.gap)[0]!;
    if (near.gap < (touch ? 22 : 12)) openFresh(near.e);
  };

  const found = find(all, query);
  const lit = new Set(found.map((h) => h.entry.id));
  const told = places
    .map((p) => ({ p, km: distanceKm(here, centre(p)) }))
    .filter((t) => t.km < 9)
    .sort((a, b) => a.km - b.km)[0]?.p;
  const others = all.filter((e) => e !== here);
  const size = 1 / zoom.k;

  return (
    <main className="atlas">
      <section className="look" aria-label="The two pictures">
        <Viewer
          left={{
            src: here.then,
            label: here.date.slice(0, 4),
            detail: `Spy satellite, ${longDate(here.date)}`,
            alt: `${here.name}, ${here.province} from space on ${longDate(here.date)}`,
          }}
          right={{
            src: here.now,
            label: here.today.date.slice(0, 4),
            detail: `Sentinel-2, ${longDate(here.today.date)}`,
            alt: `${here.name}, ${here.province} from space on ${longDate(here.today.date)}`,
          }}
          image={IMAGE}
          introKey={here.id}
          brisk
        />
        <div className="caption">
          <div>
            <h2>
              {here.name}, {here.province}
            </h2>
            <p>The pictures show 12 by 9 kilometres, with north up.</p>
          </div>
          <p className="near">
            Nearby:{" "}
            {nearby(here, all, 3).map((n, i) => (
              <span key={n.entry.id}>
                {i > 0 && ", "}
                {link(n.entry, n.entry.name, openFresh)} ({Math.round(n.km)} km {n.way})
              </span>
            ))}
          </p>
          <div className="acts">
            {told && (
              <button type="button" onClick={() => go(`/${told.id}`)}>
                Read the story: {stories.find((s) => s.id === told.id) ? told.name : ""}
              </button>
            )}
            <button type="button" onClick={() => openFresh(others[Math.floor(Math.random() * others.length)]!)}>
              Show me another place
            </button>
          </div>
        </div>
      </section>

      <section className="finder" aria-label="Find a place">
        <h1>{all.length} places, then and now</h1>
        <p>The old photos of the Visayas are blank, so the map does not show places there.</p>
        <label>
          <span>Find a town or a province</span>
          <input
            type="search"
            value={query}
            placeholder="Baler, Cavite, Isabela"
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && found[0] && open(found[0].entry)}
          />
        </label>
        <div className="atlasmap">
          <PhMap map={map} label={`Map of the Philippines with ${all.length} places`} role="img" onTap={tap} centre={here}>
            {all.map((e) => {
              const [x, y] = at(e);
              const faded = query.trim() && !lit.has(e.id);
              return <circle key={e.id} className={faded ? "dot faded" : "dot"} cx={x} cy={y} r={4.2 * size} />;
            })}
            <circle className="dot here" cx={at(here)[0]} cy={at(here)[1]} r={8 * size} strokeWidth={3 * size} />
          </PhMap>
        </div>
        <div className="list" tabIndex={0} role="region" aria-label="List of places">
          {query.trim() ? (
            found.length ? (
              <ul>
                {found.map(({ entry: e, town }) =>
                  town ? (
                    <li key={`${e.id} ${town.name} ${town.province}`}>
                      {link(e, `${town.name}, ${town.province}`)} <small>in the picture of {e.name}</small>
                    </li>
                  ) : (
                    <li key={e.id}>{link(e, `${e.name}, ${e.province}`)}</li>
                  ),
                )}
              </ul>
            ) : (
              <p>
                The atlas does not have "{query.trim()}". Clouds hide many towns in the old photos, so try a town near it.
              </p>
            )
          ) : (
            byProvince(all).map(([province, list]) => (
              <div key={province}>
                <h2>{province}</h2>
                <ul>
                  {list.map((e) => (
                    <li key={e.id}>{link(e)}</li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
