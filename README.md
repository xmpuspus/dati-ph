# Dati

[![CI](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml/badge.svg)](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Data: CC BY 4.0](https://img.shields.io/badge/data-CC%20BY%204.0-blue.svg)](LICENSE)

> "Dati" is Tagalog for "before". Slide between US spy-satellite photos from 1979 and 1984 and today, over five places in the Philippines. Then play Saan ito? ("Where is this?"), a daily game that shows one old spy photo and asks where it is. The page runs in your browser, and you don't sign in.

[![A screen recording of Dati. The yellow line slides from a grey 1984 photo of Mount Pinatubo to a green picture of today, and a crater lake appears. The Bulacan coast follows, where open water covers old fishponds. In the last part, a player guesses the place in an old photo on a map](docs/demo/walkthrough.gif)](docs/demo/walkthrough.mp4)

<sub>A screen recording of the page, played 1.5 times faster. The [MP4](docs/demo/walkthrough.mp4) plays in real time. The dot shows the pointer. A second [recording](docs/demo/phone.mp4) shows the page on a phone.</sub>

## The five places changed in different ways

| Place | Old photo | What you can see |
|---|---|---|
| Mount Pinatubo | 20 February 1984 | The mountain before its crater lake. Pick 1992 to see the ash, seven months after the eruption. |
| Manila Bay | 21 February 1984 | Open water where city blocks and new islands stand today. |
| Subic Bay | 20 February 1984 | The US naval base, with a runway in the same place as today's. |
| Taal Volcano | 11 July 1979 | The volcano's island, green in 1990 and mostly brown six years after the 2020 eruption. |
| Bulacan coast | 21 February 1984 | Fishponds that reached the bay. Open water covers many of them today. |

## The photos come from a declassified spy satellite

KH-9 HEXAGON satellites photographed the world on film from 1971 to 1984. The [US Geological Survey](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-declassified-data-declassified-satellite-imagery-3) publishes the photos in the public domain. Dati uses the free previews, where one pixel covers about 10 metres. The full film shows far more detail, and a new scan costs $30 per photo.

## The old photos sit within about 14 to 32 metres of later pictures

The archive's corner positions can be off by kilometres. The build finds hundreds of features that appear in both the spy photo and a Landsat picture, and bends the photo until they meet. It then measures the gap against a 2001 or 2002 picture that the fit did not use. The check works only where the ground still looks alike, so it covers part of each picture.

| Place | Typical gap | Patches compared | Picture within 1.5 km of a patch |
|---|---:|---:|---:|
| Mount Pinatubo | 32 m | 152 | 51% |
| Manila Bay | 14 m | 29 | 31% |
| Subic Bay | 22 m | 659 | 84% |
| Taal Volcano | 30 m | 139 | 66% |
| Bulacan coast | 22 m | 74 | 48% |

[docs/methodology.md](docs/methodology.md) gives every step and its limits.

## Limits

- Each picture shows one day. Tide, season and flood change what looks like land.
- The previews are too coarse to show single houses.
- The pictures do not show who or what caused a change.

## Run it

```bash
cd app
pnpm install
pnpm dev          # http://localhost:5184
pnpm test         # unit tests
pnpm e2e          # browser tests on desktop and phone
```

To rebuild the pictures, install [uv](https://docs.astral.sh/uv/) and run:

```bash
uv sync
uv run python pipeline/get_spy.py # spy photo previews, no login
pipeline/build_places.sh          # open pictures, alignment, merge
uv run pytest
```

## Related projects

- [SpaceFromSpace](https://spacefromspace.com/declassified-map-search/) maps declassified photos from around the world.
- [CORONA Atlas](https://corona.cast.uark.edu/) places 1960s photos on a map, first for the Middle East.
- [sinkmap.ph](https://github.com/xmpuspus/sinkmap-ph) measures how fast the ground sinks under Philippine cities.

## Licence

Code is MIT. The aligned pictures and data are CC BY 4.0. Source pictures and fonts keep their own terms, which [LICENSE](LICENSE) lists.
