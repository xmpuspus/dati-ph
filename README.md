# Dati: the Philippines, before

[![CI](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml/badge.svg)](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Pictures: CC BY 4.0](https://img.shields.io/badge/pictures-CC%20BY%204.0-blue.svg)](LICENSE)

Between 1979 and 1984, US spy satellites photographed the Philippines on film. Dati puts those photos on top of satellite pictures of today, so you can drag a line across a place and see what changed.

"Dati" is Tagalog for "before".

[![A recording of the page. A yellow line slides from a grey 1984 photo of Mount Pinatubo to a green picture of today, and a crater lake appears. Then the Bulacan coast shows open water over old fishponds.](docs/demo/slide.gif)](docs/demo/slide.mp4)

<sub>A recording of the real page, a little faster than real time. The white ring is the pointer. Click a recording to open the video.</sub>

## Find your town among 96 places

The map page has a dot for each place with a clear old photo. Type a town, or tap a dot. Each pair of pictures covers 12 by 9 kilometres.

[![A recording of the map page. A visitor types the name of a town, opens it, and drags the line between the old photo and the new picture.](docs/demo/find.gif)](docs/demo/find.mp4)

## Guess the place in a new photo every day

"Saan ito?" means "Where is this?". You get one old photo and five guesses on a map. Each miss tells you how far away the place is, and in which direction.

[![A recording of the game. A visitor taps the map, reads how far the guess was, guesses again, and the old photo slides open to today.](docs/demo/guess.gif)](docs/demo/guess.mp4)

## Some places have their own story

Each story page explains what changed, has more years to pick from, and labels the picture.

<table>
<tr><th width="50%">Then</th><th width="50%">Now</th></tr>
<tr>
<td><img src="app/public/scenes/pinatubo/then.webp" alt="Mount Pinatubo in 1984, a rough grey mountain without a lake"></td>
<td><img src="app/public/scenes/pinatubo/now.webp" alt="Mount Pinatubo in 2025, with a dark lake in its crater and pale ash in the valleys"></td>
</tr>
<tr><td colspan="2"><b>Mount Pinatubo, 1984 and 2025.</b> The top of the mountain collapsed in the 1991 eruption. A lake fills the crater now.</td></tr>
<tr>
<td><img src="app/public/scenes/manila/then.webp" alt="Manila Bay in 1984, with open water along the shore"></td>
<td><img src="app/public/scenes/manila/now.webp" alt="Manila Bay in 2026, with city blocks and new islands in the bay"></td>
</tr>
<tr><td colspan="2"><b>Manila Bay, 1984 and 2026.</b> City blocks and new islands stand where the old photo shows open water.</td></tr>
<tr>
<td><img src="app/public/scenes/bulacan/then.webp" alt="The Bulacan coast in 1984, with fishponds that reach the bay"></td>
<td><img src="app/public/scenes/bulacan/now.webp" alt="The Bulacan coast in 2025, with open water over many of the old fishponds"></td>
</tr>
<tr><td colspan="2"><b>Bulacan coast, 1984 and 2025.</b> Fishponds reached the bay. Open water covers many of them today.</td></tr>
</table>

[All 5 places with a story](docs/places.md) are in the gallery, with the limits and the sources of each one.

## A program bends each strip of film until it fits the map

The satellite swung its camera from side to side, so each photo is a long, bent strip. The archive's own positions can be wrong by kilometres. The program looks for features that the old photo shares with a later satellite picture, and bends the photo until they meet.

![Three steps with real pictures of Taal Volcano. First, the whole 1979 strip with the volcano outlined. Second, lines join the same features in the old photo and in a 1990 picture. Third, the finished photo beside today's picture, with a shore that continues across the line.](docs/img/how-it-lines-up.jpg)

[How Dati lines up a photo](docs/methodology.md) gives every step.

## The old photos sit about 14 to 32 metres from later pictures

The build measures each story photo against a later picture that the fit did not use. That works only where the ground still looks the same, so the check covers part of each picture. The [gallery](docs/places.md) gives the result for each place.

Each photo on the map page and in the game passes its own check. At least three parts of the photo must agree on the position, and the offset must be 100 metres or less.

## What the pictures cannot tell you

- Each picture shows one day. Tide, season and floods change what looks like land.
- One pixel covers about 10 metres, so you cannot see single houses.
- The pictures show that a place changed. They do not show who or what changed it.
- Clouds hide many towns in the old photos, so the map has gaps.

## Every picture comes from an open archive

| Picture | Years | Source | Terms |
|---|---|---|---|
| KH-9 HEXAGON spy photos | 1979 to 1984 | [US Geological Survey](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-declassified-data-declassified-satellite-imagery-3) | Public domain |
| Landsat 5 and 7 | 1988 to 2002 | US Geological Survey, through [Planetary Computer](https://planetarycomputer.microsoft.com/) | Public domain |
| Sentinel-2 | 2025 and 2026 | Copernicus, through [Earth Search](https://earth-search.aws.element84.com/v1) | Free to use with credit |

Dati uses the free previews of the spy photos. The full film shows far more detail, and a new scan costs $30 per photo.

## Run it on your computer

You need [Node.js](https://nodejs.org/) and [pnpm](https://pnpm.io/). The pictures are in this repository, so you don't need an account or a key.

```bash
git clone https://github.com/xmpuspus/dati-ph.git
cd dati-ph/app
pnpm install
pnpm dev          # opens on http://localhost:5184
```

To run the checks:

```bash
pnpm test         # unit tests
pnpm e2e          # browser tests, desktop and phone
```

To build the pictures again from the archives, install [uv](https://docs.astral.sh/uv/) and run this from the top folder:

```bash
uv sync
uv run python pipeline/get_spy.py   # old photo previews, no login
pipeline/build_places.sh            # later pictures, fit, and accuracy check
uv run pytest
```

| Folder | What it holds |
|---|---|
| `app/` | The website, with its pictures in `app/public/` |
| `pipeline/` | The Python programs that fetch, fit and check the pictures |
| `data/` | The list of old photos, and the game's places |
| `docs/` | The method, the recordings and the figure |

## Related projects

- [CORONA Atlas](https://corona.cast.uark.edu/) puts 1960s spy photos on a map, first for the Middle East.
- [SpaceFromSpace](https://spacefromspace.com/declassified-map-search/) maps declassified photos from around the world.
- [sinkmap.ph](https://github.com/xmpuspus/sinkmap-ph) shows how fast the ground sinks under Philippine cities.

## Licence

The code is MIT. The fitted pictures and the data are CC BY 4.0. The source pictures and the fonts keep their own terms, which [LICENSE](LICENSE) lists.
