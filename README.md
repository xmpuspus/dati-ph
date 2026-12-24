# Dati: the Philippines, before

[![CI](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml/badge.svg)](https://github.com/xmpuspus/dati-ph/actions/workflows/ci.yml)
[![Code: MIT](https://img.shields.io/badge/code-MIT-blue.svg)](LICENSE)
[![Pictures: CC BY 4.0](https://img.shields.io/badge/pictures-CC%20BY%204.0-blue.svg)](LICENSE)

Between 1979 and 1984, US spy satellites photographed the Philippines on film. Dati puts those photos on top of recent satellite pictures, so you can drag a line across a place and see what changed.

"Dati" is Tagalog for "before". Open it at [dati-ph.vercel.app](https://dati-ph.vercel.app), or [run it on your computer](#run-dati-on-your-computer). It is free, and you don't need an account.

[![A recording of the page. A yellow line slides from a grey 1984 photo of Mount Pinatubo to a green recent picture, and a crater lake appears. Then a Landsat picture of Cebu City from 1973 slides to a picture from 2025.](docs/demo/slide.gif)](docs/demo/slide.mp4)

<sub>A recording of the real page. Click a recording to open the video.</sub>

## These places looked different in the 1980s

<table>
<tr><th width="50%">Then</th><th width="50%">Now</th></tr>
<tr>
<td><img src="app/public/scenes/sanroque/then.webp" alt="A river winds between steep hills in 1984"></td>
<td><img src="app/public/scenes/sanroque/now.webp" alt="A dark lake behind a dam in 2026"></td>
</tr>
<tr><td colspan="2"><b>San Roque Dam, Pangasinan, 1984 and 2026.</b> The Agno River wound through these hills. Today a lake covers that stretch, behind a dam.</td></tr>
<tr>
<td><img src="app/public/scenes/tuguegarao/then.webp" alt="Two rivers meet beside a small town in 1984"></td>
<td><img src="app/public/scenes/tuguegarao/now.webp" alt="A city between the same two rivers in 2026"></td>
</tr>
<tr><td colspan="2"><b>Tuguegarao, Cagayan, 1984 and 2026.</b> A city fills the land between two rivers. The Cagayan River has moved its banks.</td></tr>
<tr>
<td><img src="app/public/scenes/mapanuepe/then.webp" alt="A river valley with a pale open mine in 1984"></td>
<td><img src="app/public/scenes/mapanuepe/now.webp" alt="A dark lake in the same valley in 2026"></td>
</tr>
<tr><td colspan="2"><b>Mapanuepe Lake, Zambales, 1984 and 2026.</b> Mud from Pinatubo's 1991 eruption blocked the river. A lake filled the valley.</td></tr>
</table>

[All 28 places with a story](docs/places.md) are in the gallery. On the site, each one has its own page. It explains what changed, labels the pictures, and shows the years in between.

26 of them start with a spy photo. Cebu and Tacloban start with a Landsat picture from 1973, because the free previews of the spy photos are blank in the Visayas.

## Find your town among 301 places

The map has a dot for each place where the old photo is clear. Type the name of a town, or tap a dot. Each pair of pictures shows 12 by 9 kilometres. Most dots are on Luzon, because the archive has few clear photos of the other islands. The page leaves out the place in today's puzzle, so it shows 300.

If the map does not have your town, the search shows the nearest pictures, with the distance and the direction.

The map does not show the Visayas. A search for a town there leads to the stories of Cebu and Tacloban.

[![A recording of the map page. A visitor taps a dot and drags the line between the two pictures. Then the visitor types Davao City and opens it from the results.](docs/demo/find.gif)](docs/demo/find.mp4)

## Guess the place in a new photo every day

"Saan ito?" means "Where is this?". You get one old photo and five guesses on a map. Each miss tells you how far away the place is, and in which direction. The game has 120 photos, so it starts again on 22 April 2027.

[![A recording of the game. A visitor taps the map, reads how far away the guess was, and guesses again. Then the old photo slides open to a recent picture.](docs/demo/guess.gif)](docs/demo/guess.mp4)

## You can share, save, print and reuse a comparison

- **Share** sends the address of a place with the years that you picked.
- **Download** makes one picture file with both pictures, their dates and the credit.
- **Embed** copies the code that puts a story or a place of the map on your own site.
- **Full screen** fills a classroom screen and makes the labels larger.
- Print a story to get a one-page handout with room for an answer.
- The page `/stories` lists every story by theme.
- The game counts your wins in a row, and you can send your result without giving the answer away.

The pictures are free to use. Keep the credit line, because the CC BY 4.0 licence and Copernicus ask for it. It gives the year of the recent picture, for example: "Pictures: USGS. Contains modified Copernicus Sentinel data 2025. Lined up by Dati, CC BY 4.0."

## The site also fits a phone screen

<a href="docs/demo/phone.mp4"><img src="docs/demo/phone.gif" width="300" alt="A recording on a phone screen. A finger drags the line across Mount Pinatubo and picks the year 1992."></a>

## A program stretches each spy photo to fit the map

The spy camera swung from side to side, so each photo is a long, curved strip. The archive lists where each strip lies, but the position can be wrong by kilometres. The program finds points that the old photo shares with a later satellite picture. Then it stretches the photo until those points line up.

![Three steps with real pictures of Taal Volcano. First, the whole 1979 strip with the volcano outlined. Second, lines join the same points in the old photo and in a 1990 picture. Third, the finished photo beside a recent picture, with a shore that continues across the line.](docs/img/how-it-lines-up.jpg)

For Cebu and Tacloban, `pipeline/old_landsat.py` makes the 1973 picture from one Landsat scene. It mends the red lines of a faulty detector and mixes green, red and infrared light into a colour picture. The archive gives the position of the scene, so the program does not stretch it.

[How Dati lines up a photo](docs/methodology.md) explains every step.

### The typical error of an old story picture is about 10 to 36 metres

To test each old picture, we compare it with a later picture that we did not use to line it up. The test works only where the ground still looks the same, so it covers part of each picture. The [gallery](docs/places.md) gives the result for each place.

Photos on the map and in the game pass a simpler test. At least three parts of the photo must agree on the position, and the typical error must be 100 metres or less. In steep mountains, parts of a photo can be farther off.

## What the pictures cannot tell you

- Each picture shows one day. Tides, seasons and floods change what looks like land.
- One pixel covers 10 metres or more, so small houses do not show.
- One pixel of the 1973 pictures of Cebu and Tacloban covers 60 to 80 metres, so streets do not show.
- The pictures show that a place changed. They do not show who or what changed it.
- Clouds hide many towns in the old photos, so the map has gaps.
- Dati uses the free previews of the old film. A copy with full detail costs $30 per photo.

## Every picture comes from an open archive

| Picture | Years | Source | Terms |
|---|---|---|---|
| KH-9 HEXAGON spy photos | 1979 to 1984 | [US Geological Survey](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-declassified-data-declassified-satellite-imagery-3) | Public domain |
| Landsat 1 (Cebu and Tacloban) | 1973 | US Geological Survey, through [Planetary Computer](https://planetarycomputer.microsoft.com/) | Public domain |
| Landsat 4, 5 and 7 | 1988 to 2003 | US Geological Survey, through [Planetary Computer](https://planetarycomputer.microsoft.com/) | Public domain |
| Sentinel-2 | 2025 and 2026 | Copernicus, through [Earth Search](https://earth-search.aws.element84.com/v1) | Free to use with credit |

## Run Dati on your computer

You need [pnpm](https://pnpm.io/) and [Node.js](https://nodejs.org/) 22, 24 or 26. For Node.js 22, use 22.12 or later. The pictures are in this repository, so the download is about 200 MB.

```bash
git clone --depth 1 https://github.com/xmpuspus/dati-ph.git
cd dati-ph/app
pnpm install
pnpm dev          # open http://localhost:5184
```

To run the checks, stay in the `app` folder:

```bash
pnpm test                                       # unit tests
pnpm exec playwright install chromium webkit    # once, for the browser tests
pnpm e2e                                        # browser tests, desktop, phone and the engine of Safari
```

You need the next steps only to build the story pictures again from the archives. Install [uv](https://docs.astral.sh/uv/), and start in the top folder of the repository:

```bash
uv sync                              # gets Python 3.12 or later if you need it
uv run python pipeline/get_spy.py    # old photo previews, no account
pipeline/build_places.sh             # Landsat and Sentinel-2 pictures, line-up, position test and small copies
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

The code is MIT. The lined-up pictures and Dati's own data are CC BY 4.0. The source pictures, the place names and the fonts keep their own terms, which [LICENSE](LICENSE) lists.
