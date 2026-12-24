import { useEffect, useState, type ReactNode } from "react";
import {
  alsoShown,
  byProvince,
  find,
  findStories,
  findTitles,
  inVisayas,
  LONGEST_QUERY,
  nearby,
  nearestPictures,
  otherName,
  storyTown,
  type Entry,
  type FarTown,
  type Picture,
  type TownRow,
} from "../lib/atlas";
import { creditLine, entryPictures, entrySides } from "../lib/captions";
import { distanceKm } from "../lib/game";
import { follow } from "../lib/input";
import type { Shapes } from "../lib/map";
import { entryTitle } from "../lib/pages";
import { usePhone } from "../lib/phone";
import { useFile } from "../lib/load";
import { embedCode } from "../lib/take";
import type { Place, Story } from "../types";
import { Ask } from "./Ask";
import { CebuAndTacloban } from "./CebuAndTacloban";
import { PhMap, usePhMap, type Tap } from "./PhMap";
import { Tools } from "./Tools";
import { Viewer } from "./Viewer";

type Props = {
  entries: Entry[];
  /** The outline of the map. The pictures do not wait for it. */
  shapes: Shapes | null;
  noMap: boolean;
  /** Null until the two story files arrive. The pictures do not wait for them. */
  places: Place[] | null;
  stories: Story[] | null;
  noStories: boolean;
  onRetry: () => void;
  id: string;
  go: (to: string) => void;
};

const IMAGE = { w: 1200, h: 900 };
const TOWNS_FAILED = "The list of towns did not load.";
/** San Roque Dam, and Mount Pinatubo on the day when the dam is the puzzle. */
const START = ["g017", "g004"];

const centre = (p: Place) => ({
  lon: p.corners.reduce((sum, c) => sum + c[0], 0) / p.corners.length,
  lat: p.corners.reduce((sum, c) => sum + c[1], 0) / p.corners.length,
});

export function Atlas(props: Props) {
  const { entries: all, shapes, noMap, noStories, onRetry, id, go } = props;
  const places = props.places ?? [];
  const stories = props.stories ?? [];
  const waiting = !noStories && !(props.places && props.stories);
  const start = START.flatMap((g) => all.find((e) => e.game === g) ?? [])[0];
  // Without a place, the address belongs to the one that the map hides today.
  const here = id ? all.find((e) => e.id === id) : (start ?? all[0]);
  const [query, setQuery] = useState("");
  const asked = query.trim();
  const phone = usePhone();

  const open = (e: Entry) => go(`/map/${e.id}`);
  // A place from the map or from "Nearby" is often outside the search, so an old search must not hide its dot.
  const openFresh = (e: Entry) => {
    setQuery("");
    open(e);
  };
  const link = (e: Entry, text = e.name, act = open) => (
    <a href={`/map/${e.id}`} aria-current={e === here ? "true" : undefined} onClick={follow(() => act(e))}>
      {text}
    </a>
  );

  const direct = find(all, query);
  const named = findStories(places, query, direct.length > 0);
  // The words of the titles are common ones, so they count only when no name fits.
  const titles = named.length + direct.length ? [] : findTitles(stories, query);
  const first = titles.length ? places.filter((p) => titles.some((s) => s.id === p.id)) : named;
  const visayas = inVisayas(query);
  // Nobody can say that a story is not here before the stories are here.
  const missed = !!asked && !(first.length + direct.length) && !waiting && !noStories;
  const towns = useFile<TownRow[]>("/atlas/towns.json", missed, "");
  const now = missed && towns.data ? otherName(query, towns.data) : null;
  // A search for the old name of a town goes on with its name of today.
  const wanted = now ? `${now.name}, ${now.province}` : query;
  const found = now ? find(all, wanted) : direct;
  const told = now ? findStories(places, wanted, found.length > 0) : first;
  const count = told.length + found.length;
  const lost = missed && !count;
  const others = all.filter((e) => e !== here);
  const another = (
    <button type="button" onClick={() => openFresh(others[Math.floor(Math.random() * others.length)]!)}>
      Show me another place
    </button>
  );

  const look = (
    <section className="look" aria-label="The two pictures" key="look">
      {here ? (
        <Look here={here} chosen={!!id} all={all} places={places} go={go} link={(e) => link(e, e.name, openFresh)}>
          {another}
        </Look>
      ) : (
        <div className="away">
          <h2 data-arrive={id ? true : undefined} tabIndex={-1}>
            This place is back tomorrow
          </h2>
          <p>Its pictures are not on the map today.</p>
          <div className="acts">{another}</div>
        </div>
      )}
    </section>
  );
  const title = <h1 key="title">{all.length} places, then and now</h1>;
  const why = (
    <p className="why" key="why">
      The old spy photos of the Visayas are blank, so the map does not show places there. The stories of{" "}
      <CebuAndTacloban go={go} /> start with Landsat pictures from 1973.
    </p>
  );
  const miss = lost && !visayas && towns.data ? nearestPictures(query, towns.data, all, places) : null;
  const picture = (p: Picture) => (
    <li key={"story" in p ? p.story : p.entry.id}>
      {"story" in p ? (
        <a href={`/${p.story}`} onClick={follow(() => go(`/${p.story}`))}>
          {p.name}
        </a>
      ) : (
        link(p.entry, `${p.name}, ${p.entry.province}`)
      )}{" "}
      <small>
        {"story" in p ? "a story, " : ""}
        {Math.round(p.km)} km {p.way}
      </small>
    </li>
  );
  const called = (t: FarTown) => (now ? `${now.was}, also called ${t.name},` : t.name);
  const inThese = (t: FarTown) => `is in ${t.near.length === 1 ? "this picture" : "these pictures"}:`;
  const notHere = (towns: FarTown[]) =>
    towns.map((t) => (
      <div key={`${t.name} ${t.province}`}>
        <p>
          {towns.length > 1 ? `${t.name}, ${t.province},` : called(t)}{" "}
          {t.shown ? inThese(t) : "is not on the map. The nearest pictures:"}
        </p>
        <ul>{t.near.map(picture)}</ul>
      </div>
    ));
  const nothing = () => {
    if (visayas || miss === "visayas")
      return (
        <p>
          The old spy photos of the Visayas are blank, so the map does not have "{asked}". The stories of{" "}
          <CebuAndTacloban go={go} /> start with Landsat pictures from 1973.
        </p>
      );
    if (miss) return notHere(miss);
    // Without the list of towns, nobody can say whether the town is here.
    if (towns.failed)
      return (
        <p className="nostories">
          {TOWNS_FAILED}{" "}
          <button type="button" onClick={towns.retry}>
            Try again
          </button>
        </p>
      );
    if (!towns.data) return <p className="nostories">Looking for the nearest pictures…</p>;
    return <p>The map does not have "{asked}". Check the spelling, or try a town near it.</p>;
  };
  const also = now ? `${now.was} is also called ${now.name}. ` : "";
  // A screen reader hears how the search went, because the list changes far from the box.
  const status = () => {
    if (!asked || waiting) return "";
    if (count) return `${also}${count} ${count === 1 ? "result" : "results"}`;
    if (!lost) return "";
    if (visayas || miss === "visayas") return `The map does not have "${asked}". The old photos of the Visayas are blank.`;
    if (miss?.[0]!.shown) return `${called(miss[0]!)} ${inThese(miss[0]!)} ${miss[0]!.near.map((p) => p.name).join(", ")}`;
    if (miss) return `${called(miss[0]!)} is not on the map. The list shows the nearest pictures.`;
    if (towns.failed) return TOWNS_FAILED;
    return towns.data ? `The map does not have "${asked}".` : "";
  };
  const finder = (
    <div className="finder" role="search" key="finder">
      <label>
        <span>{phone ? "Type your town" : "Find a town or a province"}</span>
        <input
          type="search"
          value={query}
          placeholder="Baler, Cavite, Isabela"
          autoComplete="off"
          maxLength={LONGEST_QUERY}
          onChange={(e) => setQuery(e.target.value.slice(0, LONGEST_QUERY))}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            if (told[0]) go(`/${told[0].id}`);
            else if (found[0]) open(found[0].entry);
          }}
        />
      </label>
      {/* A phone has the map far down, below the pictures. The page of one place zooms its map in. */}
      {phone && !asked && !id && (
        <a className="tomap" href="#map">
          See all {all.length} places on the map
        </a>
      )}
      <p className="unseen" aria-live="polite">
        {status()}
      </p>
    </div>
  );
  const map = (
    <div className="atlasmap" id="map" key="map">
      {shapes ? (
        <Dots
          shapes={shapes}
          all={all}
          here={here}
          zoomIn={!!id}
          lit={asked ? new Set(found.map((h) => h.entry.id)) : null}
          onOpen={openFresh}
        />
      ) : (
        <p className="blank">{noMap ? "The map did not load. The search still works." : "Drawing the map…"}</p>
      )}
    </div>
  );
  const shows = (p: Place) => (titles.length ? undefined : storyTown(p, wanted));
  const results = (
    <ul>
      {told.map((p) => (
        <li key={p.id}>
          <a href={`/${p.id}`} onClick={follow(() => go(`/${p.id}`))}>
            {p.name}
          </a>{" "}
          <small>{shows(p) ? `a story that shows ${shows(p)}` : "a story with labels on the pictures"}</small>
        </li>
      ))}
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
  );
  const everything = byProvince(all).map(([province, list]) => (
    <div key={province}>
      <h2>{province}</h2>
      <ul>
        {list.map((e) => (
          <li key={e.id}>{link(e)}</li>
        ))}
      </ul>
    </div>
  ));
  const list = (
    <div className="list" tabIndex={0} role="region" aria-label="List of places" key="list">
      {asked && waiting && <p className="nostories">The stories are still loading.</p>}
      {asked && noStories && (
        <p className="nostories">
          The stories did not load, so the search can miss one.{" "}
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
      {!asked && (
        <a
          className="skiplist"
          href="#listend"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById("listend")?.focus();
          }}
        >
          Skip the list
        </a>
      )}
      {asked && count > 0 && also && <p>{also.trim()}</p>}
      {!asked ? everything : count ? results : lost && nothing()}
      {inVisayas(wanted) && told.some((p) => p.id === "cebu" || p.id === "tacloban") && (
        <p>The old spy photos of the Visayas are blank, so this story starts with a Landsat picture from 1973.</p>
      )}
      {!asked && (
        <p className="unseen" id="listend" tabIndex={-1}>
          End of the list of places
        </p>
      )}
    </div>
  );

  // The document has the order of the screen, so that the keyboard and a screen reader follow it.
  // A phone starts with the title and the search, and its results come right after it.
  // The page of one place starts with its pictures.
  const search = asked ? [finder, list] : [finder];
  const rest = asked ? [map] : [map, list];
  const parts = id ? [look, ...search, why, title, ...rest] : [title, ...search, look, why, ...rest];
  return (
    <main className={asked ? "atlas asked" : "atlas"}>{phone ? parts : [title, why, finder, map, list, look]}</main>
  );
}

type LookProps = Pick<Props, "go"> & {
  places: Place[];
  here: Entry;
  /** The address names this place, so a visit takes the focus to its heading. */
  chosen: boolean;
  all: Entry[];
  link: (e: Entry) => ReactNode;
  /** One more button beside the link to the story. */
  children: ReactNode;
};

/** The two pictures of a place, with its name and the places near it. */
function Look({ here, chosen, all, places, go, link, children }: LookProps) {
  const told = places
    .map((p) => ({ p, km: distanceKm(here, centre(p)) }))
    .filter((t) => t.km < 9)
    .sort((a, b) => a.km - b.km)[0]?.p;
  const name = `${here.name}, ${here.province}`;
  const also = alsoShown(here);
  const sides = entrySides(here);
  return (
    <>
      <Viewer left={sides[0]} right={sides[1]} image={IMAGE} introKey={here.id} brisk />
      <Tools
        key={here.id}
        id={here.id}
        title={entryTitle(here)}
        picture={{
          name,
          image: IMAGE,
          sides,
          credit: creditLine(entryPictures(here)),
          address: `${location.origin}/map/${here.id}`,
        }}
        embed={embedCode(
          location.origin,
          `/embed/map/${here.id}`,
          `${name}, ${sides[0].label} and ${sides[1].label}, from Dati`,
        )}
      />
      <div className="caption">
        <div>
          <h2 data-arrive={chosen || undefined} tabIndex={-1}>
            {name}
          </h2>
          <p>The pictures show 12 by 9 kilometres, with north up.</p>
          {also && <p>This picture also shows {also}.</p>}
        </div>
        <p className="near">
          Nearby:{" "}
          {nearby(here, all, 3).map((n, i) => (
            <span key={n.entry.id}>
              {i > 0 && ", "}
              {link(n.entry)} ({Math.round(n.km)} km {n.way})
            </span>
          ))}
        </p>
        <div className="acts">
          {told && (
            <button type="button" onClick={() => go(`/${told.id}`)}>
              Read the story: {told.name}
            </button>
          )}
          {children}
        </div>
      </div>
      <Ask />
      {/* Only on paper, where nobody has About at hand. */}
      <p className="accuracy">The two pictures can lie up to 100 metres apart, and more in steep mountains.</p>
    </>
  );
}

type DotsProps = {
  shapes: Shapes;
  all: Entry[];
  here?: Entry;
  /** Moves the map to the place. Without it, the map shows the whole country. */
  zoomIn: boolean;
  /** The places that a search found. */
  lit: Set<string> | null;
  onOpen: (e: Entry) => void;
};

/** The map with a dot for each place. */
function Dots({ shapes, all, here, zoomIn, lit, onOpen }: DotsProps) {
  const map = usePhMap(shapes, 12);
  const { zoom, at } = map;

  // A place from a link or from the list can be outside the part that the map shows.
  useEffect(() => {
    if (here && zoomIn) map.show(here, Math.max(zoom.k, 3));
    else map.whole();
    // Only a new place moves the map. A visitor's own zoom must stay.
  }, [here?.id, zoomIn]);

  const tap = ({ point, touch }: Tap) => {
    const near = all
      .map((e) => {
        const [x, y] = at(e);
        return { e, gap: Math.hypot(x - point[0], y - point[1]) * zoom.k };
      })
      .sort((a, b) => a.gap - b.gap)[0]!;
    if (near.gap < (touch ? 22 : 12)) onOpen(near.e);
  };

  const size = 1 / zoom.k;
  return (
    <PhMap map={map} label={`Map of the Philippines with ${all.length} places`} role="img" onTap={tap} centre={here}>
      {all.map((e) => {
        const [x, y] = at(e);
        return <circle key={e.id} className={lit && !lit.has(e.id) ? "dot faded" : "dot"} cx={x} cy={y} r={4.2 * size} />;
      })}
      {here && <circle className="dot here" cx={at(here)[0]} cy={at(here)[1]} r={8 * size} strokeWidth={3 * size} />}
    </PhMap>
  );
}
