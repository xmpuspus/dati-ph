import { useMemo } from "react";
import { pairQuery, readPair, shownMarks } from "../lib/address";
import type { Entry } from "../lib/atlas";
import { creditLine, entryName, entryPictures, entrySides, storySide } from "../lib/captions";
import { longDate } from "../lib/dates";
import type { Size } from "../lib/view";
import type { Mark, Place, Side, Stop, Story } from "../types";
import { Viewer } from "./Viewer";

type Picture = Pick<Stop, "source" | "date">;

type FrameProps = {
  id: string;
  name: string;
  sides: [Side, Side];
  pictures: readonly [Picture, Picture];
  image: Size;
  marks?: Mark[];
  /** Where the line of a story rests. A map place has no such point. */
  rest?: number;
  credit: string;
  /** The page on Dati, and the text of the link to it. */
  link: { to: string; text: string };
};

/** Two pictures in a frame on another site, with their name, their dates and the credit. */
function Frame({ id, name, sides, pictures, image, marks, rest, credit, link }: FrameProps) {
  return (
    <main className="embed">
      <Viewer
        left={sides[0]}
        right={sides[1]}
        image={image}
        marks={marks}
        introKey={id}
        rest={rest}
        plain
      />
      <footer>
        <h1>{name}</h1>
        <a href={link.to} target="_blank" rel="noopener">
          {link.text}
        </a>
        {/* A small frame has no room for the full dates on the pictures. */}
        <p className="dates">{pictures.map((p) => longDate(p.date)).join(" and ")}</p>
        <p className="credit">{credit}</p>
      </footer>
    </main>
  );
}

export function StoryEmbed({ place, story, query }: { place: Place; story: Story; query: string }) {
  const pair = readPair(query, place, story);
  const { left, right } = pair;
  const image = useMemo(() => ({ w: place.width, h: place.height }), [place]);
  return (
    <Frame
      id={place.id}
      name={place.name}
      sides={[storySide(place, left), storySide(place, right)]}
      pictures={[left, right]}
      image={image}
      // The labels choose the view and the line, as on the page of the story. A plain viewer does not draw them.
      marks={shownMarks(place, story, pair)}
      rest={story.rest}
      credit={creditLine([left, right], place)}
      link={{ to: `/${place.id}${pairQuery(pair, place, story)}`, text: "Full story on Dati" }}
    />
  );
}

/** The size of each picture of a map place. */
const IMAGE = { w: 1200, h: 900 };

export function MapEmbed({ entry }: { entry: Entry }) {
  const pictures = entryPictures(entry);
  return (
    <Frame
      id={entry.id}
      name={entryName(entry)}
      sides={entrySides(entry)}
      pictures={pictures}
      image={IMAGE}
      credit={creditLine(pictures)}
      link={{ to: `/map/${entry.id}`, text: "Open on Dati" }}
    />
  );
}
