import { useEffect, useMemo, useState } from "react";
import { longDate, shortDate } from "../lib/dates";
import type { Place, Stop, Story } from "../types";
import { Viewer, type Side } from "./Viewer";

type Props = { places: Place[]; stories: Story[]; id: string; go: (to: string) => void };

const KIND: Record<Stop["source"], string> = {
  spy: "Spy satellite",
  landsat: "Landsat",
  sentinel: "Sentinel-2",
};

function side(place: Place, stop: Stop): Side {
  return {
    src: `/scenes/${place.id}/${stop.file}`,
    label: stop.date.slice(0, 4),
    detail: `${KIND[stop.source]}, ${longDate(stop.date)}`,
    alt: `${place.name} from space on ${longDate(stop.date)}`,
  };
}

export function PlacePage({ places, stories, id, go }: Props) {
  const place = places.find((p) => p.id === id) ?? places[0]!;
  const story = stories.find((s) => s.id === place.id)!;
  const then = place.stops[0]!;
  const later = place.stops.slice(1);
  const last = later[later.length - 1]!;
  const [pick, setPick] = useState(last.id);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setPick(last.id);
    setOpen(false);
  }, [place.id, last.id]);

  const right = later.find((s) => s.id === pick) ?? last;
  const image = useMemo(() => ({ w: place.width, h: place.height }), [place.width, place.height]);
  const marks = story.marks.filter((m) => m.side === "then" || right.id === last.id);

  return (
    <main className="place">
      <Viewer left={side(place, then)} right={side(place, right)} image={image} marks={marks} introKey={place.id}>
        <p className="edge" aria-hidden="true">
          {then.photos.map((f) => `${f}   ${shortDate(then.date)}`).join("      ")}
        </p>
      </Viewer>

      <section className={`story ${open ? "open" : ""}`} aria-label={`About ${place.name}`}>
        <h1>{story.title}</h1>
        <p className="lead">{story.lead}</p>
        <button type="button" className="more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide the story" : "Read the story"}
        </button>
        {open && (
          <div className="full">
            {story.body.map((t) => (
              <p key={t}>{t}</p>
            ))}
            <p className="limits">{story.limits}</p>
            <p className="from">
              Sources:{" "}
              {story.sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 && ", "}
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.name}
                  </a>
                </span>
              ))}
            </p>
          </div>
        )}
      </section>

      <div className="dock">
        <div className="times" role="radiogroup" aria-label="Choose the later picture">
          <span className="fixed">{then.date.slice(0, 4)}</span>
          <span className="to" aria-hidden="true">
            to
          </span>
          {later.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={s.id === right.id}
              onClick={() => setPick(s.id)}
            >
              {s.date.slice(0, 4)}
            </button>
          ))}
        </div>
        <nav className="strip" aria-label="Places">
          {places.map((p) => (
            <a
              key={p.id}
              href={`/${p.id}`}
              aria-current={p.id === place.id ? "page" : undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey) return;
                e.preventDefault();
                go(`/${p.id}`);
              }}
            >
              <img src={`/scenes/${p.id}/thumb.webp`} alt="" width={160} height={120} />
              <span>{p.name}</span>
            </a>
          ))}
        </nav>
      </div>
    </main>
  );
}
