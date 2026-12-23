import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { About } from "./components/About";
import { Atlas } from "./components/Atlas";
import { Developing } from "./components/Developing";
import { Embed } from "./components/Embed";
import { Game } from "./components/Game";
import { PlacePage } from "./components/PlacePage";
import { Stories } from "./components/Stories";
import { pageOf } from "./lib/address";
import { hideScene, type Entry } from "./lib/atlas";
import { sceneOfDay } from "./lib/game";
import { follow } from "./lib/input";
import type { Shapes } from "./lib/map";
import { ABOUT, entryTitle, GAME, HOME, MAP, MISSING, placeTitle, storiesCard } from "./lib/pages";
import { useToday } from "./lib/today";
import type { Place, Scene, Story } from "./types";

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return (await r.json()) as T;
}

/** Loads a file the first time a page needs it. Each new visit and each `retry` tries again after a failure. */
function useFile<T>(url: string, wanted: boolean, visit: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loading = useRef(false);
  useEffect(() => {
    if (!wanted || data || loading.current) return;
    loading.current = true;
    setFailed(false);
    get<T>(url)
      .then(setData, () => setFailed(true))
      .finally(() => (loading.current = false));
  }, [url, wanted, visit, data, attempt]);
  return { data, failed: failed && !data, retry: () => setAttempt((n) => n + 1) };
}

const here = () => ({ path: location.pathname, query: location.search });

export function App() {
  const [{ path, query }, setAt] = useState(here);
  const { kind, id } = pageOf(path);

  const places = useFile<Place[]>("/scenes/index.json", kind !== "saan-ito", path);
  const stories = useFile<Story[]>("/scenes/stories.json", kind !== "saan-ito" && kind !== "about", path);
  const scenes = useFile<Scene[]>("/game/scenes.json", kind === "saan-ito", path);
  const atlas = useFile<Entry[]>("/atlas/index.json", kind === "map", path);
  const shapes = useFile<Shapes>("/game/provinces.json", kind === "saan-ito" || kind === "map", path);

  // The map and the tab title must not name the place of today's puzzle.
  const today = useToday();
  const shown = useMemo(() => {
    const all = atlas.data ?? [];
    return hideScene(all, sceneOfDay(all.flatMap((e) => e.game ?? []), today));
  }, [atlas.data, today]);

  const go = useCallback((to: string) => {
    history.pushState(null, "", to);
    setAt(here());
    window.scrollTo(0, 0);
  }, []);

  /** Puts the chosen years in the address. Back must leave the story, not undo each year. */
  const keep = useCallback((to: string) => {
    history.replaceState(null, "", to);
    setAt(here());
  }, []);

  useEffect(() => {
    const back = () => setAt(here());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  const place = id ? places.data?.find((p) => p.id === id) : places.data?.[0];
  const missing =
    kind === "missing" ||
    ((kind === "story" || kind === "embed") && !!places.data && !place) ||
    (kind === "map" && !!id && !!atlas.data && !atlas.data.some((e) => e.id === id));

  const entry = kind === "map" && shown.find((e) => e.id === id);
  // The HTML file already has the right title, so it stays until the data can name the place.
  const title = missing
    ? MISSING.title
    : {
        story: id ? place && placeTitle(place) : HOME.title,
        embed: place && placeTitle(place),
        stories: stories.data && storiesCard(stories.data.length).title,
        map: entry ? entryTitle(entry) : (!id || atlas.data) && MAP.title,
        "saan-ito": GAME.title,
        about: ABOUT.title,
        missing: MISSING.title,
      }[kind];
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);

  const link = (to: string, text: string, current: boolean) => (
    <a href={to} aria-current={current ? "page" : undefined} onClick={follow(() => go(to))}>
      {text}
    </a>
  );

  const needs = {
    story: [places, stories],
    embed: [places, stories],
    stories: [places, stories],
    map: [atlas],
    "saan-ito": [scenes, shapes],
    about: [places],
    missing: [],
  }[kind];

  // In a frame on another site, the menu and the links of the site have no room.
  const framed = kind === "embed";
  let body = <Developing />;
  if (missing)
    body = (
      <main className="about">
        <h1>This page does not exist</h1>
        {framed ? (
          <p>
            <a href="/" target="_blank" rel="noopener">
              See the stories on Dati
            </a>
          </p>
        ) : (
          <p>
            Read {link("/", "the stories", false)}, or find a town on {link("/map", "the map", false)}.
          </p>
        )}
      </main>
    );
  else if (needs.some((f) => f.failed))
    body = (
      <main className="about">
        <h1>The photos did not load</h1>
        <p>Check your connection, then load the page again.</p>
      </main>
    );
  else if (needs.every((f) => f.data)) {
    if (kind === "about") body = <About places={places.data!} go={go} />;
    else if (kind === "saan-ito") body = <Game scenes={scenes.data!} shapes={shapes.data!} />;
    else if (kind === "map")
      body = (
        <Atlas
          entries={shown}
          shapes={shapes.data}
          noMap={shapes.failed}
          places={places.data}
          stories={stories.data}
          noStories={places.failed || stories.failed}
          onRetry={() => {
            places.retry();
            stories.retry();
          }}
          id={id}
          go={go}
        />
      );
    else if (kind === "stories") body = <Stories places={places.data!} stories={stories.data!} go={go} />;
    else if (kind === "embed")
      body = <Embed place={place!} story={stories.data!.find((s) => s.id === id)!} query={query} />;
    else
      body = (
        <PlacePage
          places={places.data!}
          stories={stories.data!}
          place={place!}
          home={!id}
          query={query}
          go={go}
          keep={keep}
        />
      );
  }

  if (framed) return body;
  return (
    <>
      <header className="top">
        <a className="brand" href="/" onClick={follow(() => go("/"))}>
          <strong>Dati</strong>
          <span>The Philippines, before</span>
        </a>
        <nav aria-label="Main">
          {link("/", "Stories", (kind === "story" || kind === "stories") && !missing)}
          {link("/map", "Map", kind === "map" && !missing)}
          {link("/saan-ito", "Saan ito?", kind === "saan-ito")}
          {link("/about", "About", kind === "about")}
        </nav>
      </header>
      {body}
    </>
  );
}
