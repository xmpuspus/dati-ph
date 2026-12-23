import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import { About } from "./components/About";
import { Atlas } from "./components/Atlas";
import { Game } from "./components/Game";
import { PlacePage } from "./components/PlacePage";
import { hideScene, type Entry } from "./lib/atlas";
import { sceneOfDay } from "./lib/game";
import type { Shapes } from "./lib/map";
import { useToday } from "./lib/today";
import type { Place, Scene, Story } from "./types";

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return (await r.json()) as T;
}

/** Loads a file the first time a page needs it. Each new visit tries again after a failure. */
function useFile<T>(url: string, wanted: boolean, visit: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted || data) return;
    setFailed(false);
    get<T>(url).then(setData, () => setFailed(true));
  }, [url, wanted, visit, data]);
  return { data, failed: failed && !data };
}

const TITLES: Record<string, string> = {
  map: "Map of old spy photos | Dati",
  "saan-ito": "Saan ito? Guess the place from a spy photo",
  about: "How Dati lines up the old photos",
};

const here = () => location.pathname.replace(/^\/|\/$/g, "");

export function App() {
  const [path, setPath] = useState(here);
  const [page = "", id = ""] = path.split("/");
  const inStories = !TITLES[page];

  const places = useFile<Place[]>("/scenes/index.json", true, path);
  const stories = useFile<Story[]>("/scenes/stories.json", true, path);
  const scenes = useFile<Scene[]>("/game/scenes.json", page === "saan-ito", path);
  const atlas = useFile<Entry[]>("/atlas/index.json", page === "map", path);
  const shapes = useFile<Shapes>("/game/provinces.json", page === "saan-ito" || page === "map", path);

  // The map and the tab title must not name the place of today's puzzle.
  const today = useToday();
  const shown = useMemo(() => {
    const all = atlas.data ?? [];
    return hideScene(all, sceneOfDay(all.flatMap((e) => e.game ?? []), today));
  }, [atlas.data, today]);

  const go = useCallback((to: string) => {
    history.pushState(null, "", to);
    setPath(here());
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const back = () => setPath(here());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  useEffect(() => {
    const place = places.data?.find((p) => p.id === page);
    const entry = page === "map" && shown.find((e) => e.id === id);
    document.title = entry
      ? `${entry.name}, ${entry.province}, then and now | Dati`
      : (TITLES[page] ?? (place ? `${place.name}, then and now | Dati` : "Dati: the Philippines, before"));
  }, [page, id, places.data, shown]);

  const follow = (to: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    go(to);
  };

  const link = (to: string, text: string, current: boolean) => (
    <a href={to} aria-current={current ? "page" : undefined} onClick={follow(to)}>
      {text}
    </a>
  );

  const needs = {
    map: [places, stories, atlas, shapes],
    "saan-ito": [scenes, shapes],
    about: [places],
  }[page] ?? [places, stories];

  let body = <p className="developing">Developing the photo…</p>;
  if (needs.some((f) => f.failed))
    body = (
      <main className="about">
        <h1>The photos did not load</h1>
        <p>Check your connection, then load the page again.</p>
      </main>
    );
  else if (needs.every((f) => f.data)) {
    if (page === "about") body = <About places={places.data!} />;
    else if (page === "saan-ito") body = <Game scenes={scenes.data!} shapes={shapes.data!} />;
    else if (page === "map")
      body = (
        <Atlas
          entries={shown}
          shapes={shapes.data!}
          places={places.data!}
          stories={stories.data!}
          id={id}
          go={go}
        />
      );
    else body = <PlacePage places={places.data!} stories={stories.data!} id={page} go={go} />;
  }

  return (
    <>
      <header className="top">
        <a className="brand" href="/" onClick={follow("/")}>
          <strong>Dati</strong>
          <span>The Philippines, before</span>
        </a>
        <nav aria-label="Main">
          {link("/", "Stories", inStories)}
          {link("/map", "Map", page === "map")}
          {link("/saan-ito", "Saan ito?", page === "saan-ito")}
          {link("/about", "About", page === "about")}
        </nav>
      </header>
      {body}
    </>
  );
}
