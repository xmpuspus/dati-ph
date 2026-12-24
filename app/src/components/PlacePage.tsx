import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import { leftStops, pairQuery, readPair, shownMarks, year, yearsQuery, type Pair } from "../lib/address";
import { creditLine, homeLine, introLine, KIND, startsWithLandsat, storySide } from "../lib/captions";
import { shortDate } from "../lib/dates";
import { follow, isShortcut } from "../lib/input";
import { placeTitle } from "../lib/pages";
import { usePhone } from "../lib/phone";
import { embedCode } from "../lib/take";
import type { Place, Side, Stop, Story } from "../types";
import { Ask } from "./Ask";
import { CebuAndTacloban } from "./CebuAndTacloban";
import { Doors } from "./Doors";
import { Split } from "./Split";
import { Tools } from "./Tools";
import { Viewer } from "./Viewer";

type Props = {
  places: Place[];
  stories: Story[];
  place: Place;
  /** Set on the first page of the site, which also says what the site is and leads to the map and the game. */
  home: boolean;
  /** The part of the address with the chosen years. */
  query: string;
  go: (to: string) => void;
  /** Changes the address without a new step for the Back button. */
  keep: (to: string) => void;
};

type YearsProps = { label: string; stops: Stop[]; picked: Stop; onPick: (stop: Stop) => void };

function Years({ label, stops, picked, onPick }: YearsProps) {
  if (stops.length === 1) return <span className="fixed">{year(picked)}</span>;
  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!by || isShortcut(e)) return;
    e.preventDefault();
    const next = (stops.indexOf(picked) + by + stops.length) % stops.length;
    (e.currentTarget.children[next] as HTMLElement).focus();
    onPick(stops[next]!);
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
          onClick={() => onPick(s)}
        >
          {year(s)}
        </button>
      ))}
    </div>
  );
}

export function PlacePage({ places, stories, place, home, query, go, keep }: Props) {
  const story = stories.find((s) => s.id === place.id)!;
  const stops = place.stops;
  const last = stops[stops.length - 1]!;

  const pair = readPair(query, place, story);
  const { left, right } = pair;
  const sides = [storySide(place, left), storySide(place, right)] as [Side, Side];
  /** The address for other people. A map place has one pair of pictures, so only a story needs its years. */
  const path = `/${place.id}${yearsQuery(pair)}`;
  const after = (s: Stop) => stops.slice(stops.indexOf(s) + 1);
  // A new year must not take a visitor off the first page, because its buttons would go away under the finger.
  const pick = (pair: Pair) => keep(`/${home ? "" : place.id}${pairQuery(pair, place, story)}`);

  const step = (by: number) => places[(places.indexOf(place) + by + places.length) % places.length]!;

  const phone = usePhone();

  // The row of places scrolls. Bring the current one into sight.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const now = strip.current!.querySelector<HTMLElement>("[aria-current]")!;
    strip.current!.scrollLeft = now.offsetLeft - (strip.current!.clientWidth - now.clientWidth) / 2;
  }, [place.id, phone]);

  const image = useMemo(() => ({ w: place.width, h: place.height }), [place.width, place.height]);
  const [wide, tall] = [place.width, place.height].map((px) => ((px * place.pixel_m) / 1000).toFixed(1));
  const marks = shownMarks(place, story, pair);

  const photo = (
    <Viewer
      key="photo"
      left={sides[0]}
      right={sides[1]}
      image={image}
      marks={marks}
      introKey={place.id}
      rest={story.rest}
      nudge={home}
    >
      {/* A narrow screen shows the first photo number only, so that no number ends in the middle. */}
      <p className="edge" aria-hidden="true">
        {left.source === "spy" ? (
          left.photos.map((f, i) => (
            <span key={f}>{`${i ? "      " : ""}${f}   ${shortDate(left.date)}`}</span>
          ))
        ) : (
          <span>{`${KIND[left.source].toUpperCase()}   ${shortDate(left.date)}`}</span>
        )}
      </p>
    </Viewer>
  );

  const tools = (
    <Tools
      key={path}
      id={place.id}
      title={placeTitle(place)}
      picture={{
        name: place.name,
        image,
        sides,
        credit: creditLine([left, right], place),
        address: location.origin + path,
      }}
      embed={embedCode(location.origin, `/embed${path}`, `${place.name}, ${year(left)} and ${year(right)}, from Dati`)}
    />
  );

  const title = (
    <>
      <p className={home ? "what first" : "what"}>{(home ? homeLine : introLine)(pair, place)}</p>
      <h1>{story.title}</h1>
    </>
  );
  const lead = (
    <>
      {/* Only on paper. The title and the text of the story answer the question of the handout. */}
      <p className="handout">
        {place.name}, {year(left)} and {year(right)}
      </p>
      <p className="lead">{story.lead}</p>
    </>
  );
  const doors = home && <Doors go={go} />;
  const text = (
    <>
      {story.body.map((t) => (
        <p key={t}>{t}</p>
      ))}
      <p className="limits">
        <span className="notes">{story.limits} </span>The pictures show {wide} by {tall} kilometres, with north up.
      </p>
      {left === stops[0] && place.check_2001 && (
        <p className="accuracy">
          A spot in the {year(left)} picture is typically {place.check_2001.median_m} metres away from the same spot in a
          later picture.
        </p>
      )}
      {home && (
        <p className="others">
          Of the {places.length} stories, {places.filter((p) => !startsWithLandsat(p)).length} use spy photos.{" "}
          <CebuAndTacloban go={go} /> use Landsat pictures from 1973.
        </p>
      )}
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
      <p className="onward">
        <a href={`/${step(1).id}`} onClick={follow(() => go(`/${step(1).id}`))}>
          Next: {step(1).name}
        </a>
      </p>
      <Ask />
    </>
  );

  const dock = (
    <div className="dock" key="dock">
      <div className="times">
        <Years
          label="Choose the earlier picture"
          stops={leftStops(place, story)}
          picked={left}
          onPick={(next) => pick({ left: next, right: after(next).includes(right) ? right : last })}
        />
        <span className="to" aria-hidden="true">
          to
        </span>
        <Years
          label="Choose the later picture"
          stops={after(left)}
          picked={right}
          onPick={(next) => pick({ left, right: next })}
        />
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
              onClick={follow(() => go(`/${p.id}`))}
            >
              <Split id={p.id} />
              <span>{p.name}</span>
            </a>
          ))}
        </nav>
        <button type="button" aria-label={`Next place: ${step(1).name}`} onClick={() => go(`/${step(1).id}`)}>
          ›
        </button>
      </div>
      <a className="all" href="/stories" onClick={follow(() => go("/stories"))}>
        All {stories.length} stories
      </a>
    </div>
  );

  // The document has the order of the screen, so that the keyboard and a screen reader follow it.
  // A phone has one column: the title, the photo, the ways to other places, and then the text.
  const about = `About ${place.name}`;
  const parts = phone
    ? [
        <div className="story" key="title">
          {title}
        </div>,
        photo,
        <div className="story" key="doors">
          {doors}
        </div>,
        dock,
        tools,
        <section className="story" aria-label={about} key={place.id}>
          {lead}
          {text}
        </section>,
      ]
    : [
        photo,
        tools,
        // This column scrolls, so the keyboard must reach it.
        <section className="story" aria-label={about} tabIndex={0} key={place.id}>
          {title}
          {lead}
          {doors}
          {text}
        </section>,
        dock,
      ];
  return <main className="place">{parts}</main>;
}
