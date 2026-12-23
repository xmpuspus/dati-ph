import { useMemo } from "react";
import { pairQuery, readPair, shownMarks } from "../lib/address";
import { creditLine, storySide } from "../lib/captions";
import type { Place, Story } from "../types";
import { Viewer } from "./Viewer";

type Props = { place: Place; story: Story; query: string };

/** The two pictures of a story in a frame on another site. */
export function Embed({ place, story, query }: Props) {
  const pair = readPair(query, place, story);
  const { left, right } = pair;
  const image = useMemo(() => ({ w: place.width, h: place.height }), [place]);
  return (
    <main className="embed">
      <h1>{place.name}</h1>
      {/* The labels choose the view and the line, as on the page of the story. A plain viewer does not draw them. */}
      <Viewer
        left={storySide(place, left)}
        right={storySide(place, right)}
        image={image}
        marks={shownMarks(place, story, pair)}
        introKey={place.id}
        plain
      />
      <footer>
        <p className="credit">{creditLine([left.source, right.source], place)}</p>
        <a href={`/${place.id}${pairQuery(pair, place, story)}`} target="_blank" rel="noopener">
          Full story on Dati
        </a>
      </footer>
    </main>
  );
}
