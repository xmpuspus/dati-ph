# Dati: the Philippines, before

[![CI](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml/badge.svg)](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Pictures: CC BY 4.0](https://img.shields.io/badge/pictures-CC%20BY%204.0-blue.svg)](LICENSE)

Between 1979 and 1984, US spy satellites photographed the Philippines on film. Dati puts those photos on top of recent satellite pictures, so you can drag a line across a place and see what changed.

"Dati" is Tagalog for "before". The site is not online yet, but you can [run it on your computer](#run-it-on-your-computer) in a few minutes. You don't need an account, and it is free.

[![A recording of the page. A yellow line slides from a grey 1984 photo of Mount Pinatubo to a green recent picture, and a crater lake appears. Then the Bulacan coast shows open water over old fishponds.](docs/demo/slide.gif)](docs/demo/slide.mp4)

<sub>A recording of the real page. Click a recording to open the video.</sub>

## These places looked different in the 1980s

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

[All 5 places with a story](docs/places.md) are in the gallery. On the site, each one has its own page. It explains what changed, labels the pictures, and shows the years in between.

## Find your town among 136 places

The map has a dot for each place where the old photo is clear. Type the name of a town, or tap a dot. Each pair of pictures shows 12 by 9 kilometres.

[![A recording of the map page. A visitor taps a dot and drags the line between the two pictures. Then the visitor types the name of a town and opens it.](docs/demo/find.gif)](docs/demo/find.mp4)

## Guess the place in a new photo every day

"Saan ito?" means "Where is this?". You get one old photo and five guesses on a map. Each miss tells you how far away the place is, and in which direction.

[![A recording of the game. A visitor taps the map, reads how far away the guess was, and guesses again. Then the old photo slides open to a recent picture.](docs/demo/guess.gif)](docs/demo/guess.mp4)

## The site also works on a phone

<a href="docs/demo/phone.mp4"><img src="docs/demo/phone.gif" width="300" alt="A recording on a phone screen. A finger drags the line across Mount Pinatubo and picks the year 1992."></a>

## A program stretches each old photo to fit the map

The spy camera swung from side to side, so each photo is a long, curved strip. The archive lists where each strip lies, but the position can be wrong by kilometres. The program finds points that the old photo shares with a later satellite picture. Then it stretches the photo until those points line up.

![Three steps with real pictures of Taal Volcano. First, the whole 1979 strip with the volcano outlined. Second, lines join the same points in the old photo and in a 1990 picture. Third, the finished photo beside a recent picture, with a shore that continues across the line.](docs/img/how-it-lines-up.jpg)

[How Dati lines up a photo](docs/methodology.md) explains every step.

### Story photos sit about 14 to 32 metres from later pictures

To test each story photo, we compare it with a later picture that we did not use to line it up. The test works only where the ground still looks the same, so it covers part of each picture. The [gallery](docs/places.md) gives the result for each place.

Photos on the map and in the game pass a simpler test. At least three parts of the photo must agree on the position, and the error must be 100 metres or less.

## What the pictures cannot tell you

- Each picture shows one day. Tides, seasons and floods change what looks like land.
- One pixel covers about 10 metres, so you cannot see single houses.
- The pictures show that a place changed. They do not show who or what changed it.
- Clouds hide many towns in the old photos, so the map has gaps.
- Dati uses the free previews of the old film. A copy with full detail costs $30 per photo.

## Every picture comes from an open archive

| Picture | Years | Source | Terms |
|---|---|---|---|
| KH-9 HEXAGON spy photos | 1979 to 1984 | [US Geological Survey](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-declassified-data-declassified-satellite-imagery-3) | Public domain |
| Landsat 5 and 7 | 1988 to 2002 | US Geological Survey, through [Planetary Computer](https://planetarycomputer.microsoft.com/) | Public domain |
| Sentinel-2 | 2025 and 2026 | Copernicus, through [Earth Search](https://earth-search.aws.element84.com/v1) | Free to use with credit |

## Run it on your computer

You need [Node.js](https://nodejs.org/) 22.12 or later and [pnpm](https://pnpm.io/). The pictures are in this repository, so the download is large.

```bash
git clone --depth 1 https://github.com/xmpuspus/dati-ph.git
cd dati-ph/app
pnpm install
pnpm dev          # open http://localhost:5184
```

To run the checks, stay in the `app` folder:

```bash
pnpm test                                # unit tests
pnpm exec playwright install chromium    # once, for the browser tests
pnpm e2e                                 # browser tests, desktop and phone
```

You need the next steps only to build the story pictures again from the archives. Install [uv](https://docs.astral.sh/uv/), and start in the top folder of the repository:

```bash
uv sync                              # gets Python 3.12 or later if you need it
uv run python pipeline/get_spy.py    # old photo previews, no account
pipeline/build_places.sh             # later pictures, line-up and position test
uv run pytest
```

[The method page](docs/methodology.md) explains how to build the map and the game.

| Folder | What it holds |
|---|---|
| `app/` | The website, with its pictures in `app/public/` |
| `pipeline/` | The Python programs that download, line up and check the pictures |
| `data/` | The list of old photos, and the places in the game and on the map |
| `docs/` | The method, the gallery, the recordings and the figure |

## Other projects with old satellite photos

- [CORONA Atlas](https://corona.cast.uark.edu/) puts 1960s spy photos on a map, first for the Middle East.
- [SpaceFromSpace](https://spacefromspace.com/declassified-map-search/) maps declassified photos from around the world.

## Licence

The code is MIT. The lined-up pictures and the data are CC BY 4.0. The source pictures and the fonts keep their own terms, which [LICENSE](LICENSE) lists.
