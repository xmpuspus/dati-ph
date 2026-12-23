import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { longDate, shortDate } from "../lib/dates";
import type { Place, Stop, Story } from "../types";
import { Viewer, type Side } from "./Viewer";

type Props = { places: Place[]; stories: Story[]; id: string; go: (to: string) => void };

const KIND: Record<Stop["source"], string> = {
  spy: "Spy satellite",
  landsat: "Landsat",
  sentinel: "Sentinel-2",
};

const year = (s: Stop) => s.date.slice(0, 4);

function side(place: Place, stop: Stop): Side {
  return {
    src: `/scenes/${place.id}/${stop.file}`,
    label: year(stop),
    detail: `${KIND[stop.source]}, ${longDate(stop.date)}`,
    alt: `${place.name} from space on ${longDate(stop.date)}`,
  };
}

type YearsProps = { label: string; stops: Stop[]; picked: Stop; onPick: (id: string) => void };

function Years({ label, stops, picked, onPick }: YearsProps) {
  if (stops.length === 1) return <span className="fixed">{year(picked)}</span>;
  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = (stops.indexOf(picked) + by + stops.length) % stops.length;
    (e.currentTarget.children[next] as HTMLElement).focus();
    onPick(stops[next]!.id);
  };
  return (
    <div className="years" role="radiogroup" aria-label={label} onKeyDown={arrows}>
      {stops.map((s) => (
        <button
          key={s.id}
          type="button"
          role="radio"
          aria-checked={s.id === picked.id}
          tabIndex={s.id === picked.id ? 0 : -1}
          onClick={() => onPick(s.id)}
        >
          {year(s)}
        </button>
      ))}
    </div>
  );
}

export function PlacePage({ places, stories, id, go }: Props) {
  const place = places.find((p) => p.id === id) ?? places[0]!;
  const story = stories.find((s) => s.id === place.id)!;
  const stops = place.stops;
  const spy = stops[0]!;
  const last = stops[stops.length - 1]!;
  const [choice, setChoice] = useState({ place: "", left: "", right: "" });

  // A choice belongs to one place. Every other place opens with its own pair.
  const mine = choice.place === place.id ? choice : { left: story.left ?? spy.id, right: last.id };
  const left = stops.find((s) => s.id === mine.left) ?? spy;
  const later = stops.slice(stops.indexOf(left) + 1);
  const right = later.find((s) => s.id === mine.right) ?? last;
  const pick = (next: Partial<typeof mine>) => setChoice({ ...mine, ...next, place: place.id });

  const step = (by: number) => places[(places.indexOf(place) + by + places.length) % places.length]!;

  // The row of places scrolls. Bring the current one into sight.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const now = strip.current!.querySelector<HTMLElement>("[aria-current]")!;
    strip.current!.scrollLeft = now.offsetLeft - (strip.current!.clientWidth - now.clientWidth) / 2;
  }, [place.id]);

  const image = useMemo(() => ({ w: place.width, h: place.height }), [place.width, place.height]);
  const marks = story.marks.filter((m) =>
    m.side === "then" ? (m.on ?? spy.id) === left.id : (m.on ?? last.id) === right.id,
  );

  return (
    <main className="place">
      <Viewer left={side(place, left)} right={side(place, right)} image={image} marks={marks} introKey={place.id}>
        <p className="edge" aria-hidden="true">
          {left === spy
            ? spy.photos.map((f) => `${f}   ${shortDate(spy.date)}`).join("      ")
            : `${KIND[left.source].toUpperCase()}   ${shortDate(left.date)}`}
        </p>
      </Viewer>

      <section className="story" aria-label={`About ${place.name}`} tabIndex={0} key={place.id}>
        <h1>{story.title}</h1>
        <p className="lead">{story.lead}</p>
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
      </section>

      <div className="dock">
        <div className="times">
          <Years
            label="Choose the earlier picture"
            stops={story.left ? stops.filter((s) => s === spy || s.id === story.left) : [spy]}
            picked={left}
            onPick={(next) => pick({ left: next })}
          />
          <span className="to" aria-hidden="true">
            to
          </span>
          <Years label="Choose the later picture" stops={later} picked={right} onPick={(next) => pick({ right: next })} />
        </div>
        <div className="strips">
          <button type="button" aria-label={`Previous place: ${step(-1).name}`} onClick={() => go(`/${step(-1).id}`)}>
            ‹
          </button>
          <nav className="strip" aria-label="Places" ref={strip}>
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
                <img src={`/scenes/${p.id}/thumb.webp`} alt="" width={160} height={120} loading="lazy" />
                <span>{p.name}</span>
              </a>
            ))}
          </nav>
          <button type="button" aria-label={`Next place: ${step(1).name}`} onClick={() => go(`/${step(1).id}`)}>
            ›
          </button>
        </div>
      </div>
    </main>
  );
}
