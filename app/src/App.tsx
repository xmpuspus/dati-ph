import { useCallback, useEffect, useState } from "react";
import { About } from "./components/About";
import { Game } from "./components/Game";
import { PlacePage } from "./components/PlacePage";
import type { Shapes } from "./lib/map";
import type { Place, Scene, Story } from "./types";

type Data = { places: Place[]; stories: Story[] };
type Play = { scenes: Scene[]; shapes: Shapes };

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return (await r.json()) as T;
}

const TITLES: Record<string, string> = {
  "saan-ito": "Saan ito? Guess the place from a spy photo",
  about: "How Dati lines up the old photos",
};

export function App() {
  const [path, setPath] = useState(() => location.pathname.replace(/^\/|\/$/g, ""));
  const [data, setData] = useState<Data | null>(null);
  const [play, setPlay] = useState<Play | null>(null);
  const [dataFailed, setDataFailed] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);

  const go = useCallback((to: string) => {
    history.pushState(null, "", to);
    setPath(to.replace(/^\/|\/$/g, ""));
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const back = () => setPath(location.pathname.replace(/^\/|\/$/g, ""));
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  useEffect(() => {
    Promise.all([get<Place[]>("/scenes/index.json"), get<Story[]>("/scenes/stories.json")]).then(
      ([places, stories]) => setData({ places, stories }),
      () => setDataFailed(true),
    );
  }, []);

  useEffect(() => {
    if (path !== "saan-ito" || play) return;
    // Each visit to the game tries again, so a short network fault does not last.
    setPlayFailed(false);
    Promise.all([get<Scene[]>("/game/scenes.json"), get<Shapes>("/game/provinces.json")]).then(
      ([scenes, shapes]) => setPlay({ scenes, shapes }),
      () => setPlayFailed(true),
    );
  }, [path, play]);

  useEffect(() => {
    const place = data?.places.find((p) => p.id === path);
    document.title = TITLES[path] ?? (place ? `${place.name}, then and now | Dati` : "Dati: the Philippines, before");
  }, [path, data]);

  const link = (to: string, text: string) => (
    <a
      href={to}
      aria-current={(to === "/" ? !TITLES[path] : `/${path}` === to) ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        go(to);
      }}
    >
      {text}
    </a>
  );

  let page = <p className="developing">Developing the photo…</p>;
  if (path === "saan-ito" ? playFailed && !play : dataFailed)
    page = (
      <main className="about">
        <h1>The photos did not load</h1>
        <p>Check your connection, then load the page again.</p>
      </main>
    );
  else if (path === "about" && data) page = <About places={data.places} />;
  else if (path === "saan-ito" && play) page = <Game scenes={play.scenes} shapes={play.shapes} />;
  else if (path !== "saan-ito" && data)
    page = <PlacePage places={data.places} stories={data.stories} id={path} go={go} />;

  return (
    <>
      <header className="top">
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey) return;
            e.preventDefault();
            go("/");
          }}
        >
          <strong>Dati</strong>
          <span>The Philippines, before</span>
        </a>
        <nav aria-label="Main">
          {link("/", "Then and now")}
          {link("/saan-ito", "Saan ito?")}
          {link("/about", "About")}
        </nav>
      </header>
      {page}
    </>
  );
}
