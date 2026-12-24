import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { About } from "./components/About";
import { Atlas } from "./components/Atlas";
import { Developing } from "./components/Developing";
import { MapEmbed, StoryEmbed } from "./components/Embed";
import { Game } from "./components/Game";
import { PlacePage } from "./components/PlacePage";
import { Safe } from "./components/Safe";
import { Stories } from "./components/Stories";
import { pageOf } from "./lib/address";
import { hideScene, type Entry } from "./lib/atlas";
import { sceneOfDay } from "./lib/game";
import { follow } from "./lib/input";
import { matched, useFile } from "./lib/load";
import type { Shapes } from "./lib/map";
import { ABOUT, entryTitle, GAME, HOME, MAP, MISSING, placeTitle, storiesCard } from "./lib/pages";
import { usePhotoWaits, useToday } from "./lib/today";
import type { Place, Scene, Story } from "./types";

const here = () => ({ path: location.pathname, query: location.search });

export function App() {
  const [{ path, query }, setAt] = useState(here);
  const { kind, id } = pageOf(path);

  const withPlaces = kind !== "saan-ito" && kind !== "embed-map";
  const placeFile = useFile<Place[]>("/scenes/index.json", withPlaces, path);
  const storyFile = useFile<Story[]>("/scenes/stories.json", withPlaces && kind !== "about", path);
  const scenes = useFile<Scene[]>("/game/scenes.json", kind === "saan-ito", path);
  const atlas = useFile<Entry[]>("/atlas/index.json", kind === "map" || kind === "embed-map", path);
  const shapes = useFile<Shapes>("/game/provinces.json", kind === "saan-ito" || kind === "map", path);
  const { places, stories } = useMemo(() => matched(placeFile.data, storyFile.data), [placeFile.data, storyFile.data]);

  // The map and the tab title must not name the place of today's puzzle.
  const today = useToday();
  const shown = useMemo(() => {
    const all = atlas.data ?? [];
    return hideScene(all, sceneOfDay(all.flatMap((e) => e.game ?? []), today));
  }, [atlas.data, today]);
  const photoWaits = usePhotoWaits(today);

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

  const place = id ? places?.find((p) => p.id === id) : places?.[0];
  // The map hides one place each day. A frame on another site must work on that day too.
  const entry = atlas.data?.find((e) => e.id === id);
  const missing =
    kind === "missing" ||
    ((kind === "story" || kind === "embed") && !!places && !place) ||
    ((kind === "map" || kind === "embed-map") && !!id && !!atlas.data && !entry);

  // The HTML file already has the right title, so it stays until the data can name the place.
  const title = missing
    ? MISSING.title
    : {
        story: id ? place && placeTitle(place) : HOME.title,
        embed: place && placeTitle(place),
        "embed-map": entry && entryTitle(entry),
        stories: stories && storiesCard(stories.length).title,
        map: entry && shown.includes(entry) ? entryTitle(entry) : (!id || atlas.data) && MAP.title,
        "saan-ito": GAME.title,
        about: ABOUT.title,
        missing: MISSING.title,
      }[kind];
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);

  const content = useRef<HTMLDivElement>(null);
  /** The page that has the focus. On the first page of a visit, the browser takes care of it. */
  const arrived = useRef(path);
  const [said, setSaid] = useState("");
  // A new page can still be loading. Then this runs again until the title stands on the screen.
  useEffect(() => {
    if (arrived.current === path) return;
    const heading =
      document.querySelector<HTMLElement>("main [data-arrive]") ?? document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    arrived.current = path;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    setSaid(title || heading.textContent!);
  });

  const link = (to: string, text: ReactNode, current: boolean) => (
    <a href={to} aria-current={current ? "page" : undefined} onClick={follow(() => go(to))}>
      {text}
    </a>
  );

  const needs = {
    story: [placeFile, storyFile],
    embed: [placeFile, storyFile],
    "embed-map": [atlas],
    stories: [placeFile, storyFile],
    map: [atlas],
    "saan-ito": [scenes, shapes],
    about: [placeFile],
    missing: [],
  }[kind];
  const retry = () => {
    // The button goes away, so the focus must go to the page that replaces it.
    arrived.current = "";
    for (const file of needs) if (file.failed) file.retry();
  };

  // In a frame on another site, the menu and the links of the site have no room.
  const framed = kind === "embed" || kind === "embed-map" || path.startsWith("/embed/");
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
        <p>Check your connection, then try again.</p>
        <div className="acts">
          <button type="button" onClick={retry}>
            Try again
          </button>
        </div>
      </main>
    );
  else if (needs.every((f) => f.data)) {
    if (kind === "about") body = <About places={places!} go={go} />;
    else if (kind === "saan-ito") body = <Game scenes={scenes.data!} shapes={shapes.data!} go={go} />;
    else if (kind === "map")
      body = (
        <Atlas
          entries={shown}
          shapes={shapes.data}
          noMap={shapes.failed}
          places={places}
          stories={stories}
          noStories={placeFile.failed || storyFile.failed}
          onRetry={() => {
            placeFile.retry();
            storyFile.retry();
          }}
          id={id}
          go={go}
        />
      );
    else if (kind === "stories") body = <Stories places={places!} stories={stories!} go={go} />;
    else if (kind === "embed")
      body = <StoryEmbed place={place!} story={stories!.find((s) => s.id === id)!} query={query} />;
    else if (kind === "embed-map") body = <MapEmbed entry={entry!} />;
    else
      body = (
        <PlacePage
          places={places!}
          stories={stories!}
          place={place!}
          home={!id}
          query={query}
          go={go}
          keep={keep}
        />
      );
  }

  body = <Safe page={path}>{body}</Safe>;
  if (framed) return body;
  return (
    <>
      <a className="skip" href="#content" onClick={follow(() => content.current!.focus())}>
        Skip to the content
      </a>
      <header className="top">
        <a className="brand" href="/" onClick={follow(() => go("/"))}>
          <strong>Dati</strong>
          <span>The Philippines, before</span>
        </a>
        <nav aria-label="Main">
          {link("/", "Stories", (kind === "story" || kind === "stories") && !missing)}
          {link("/map", "Map", kind === "map" && !missing)}
          {link(
            "/saan-ito",
            <>
              Saan ito?
              {photoWaits && kind !== "saan-ito" && (
                <i className="fresh">
                  <span className="unseen"> (a new photo today)</span>
                </i>
              )}
            </>,
            kind === "saan-ito",
          )}
          {link("/about", "About", kind === "about")}
        </nav>
      </header>
      <div id="content" ref={content} tabIndex={-1}>
        {body}
      </div>
      <div className="unseen" aria-live="polite">
        {said}
      </div>
    </>
  );
}
