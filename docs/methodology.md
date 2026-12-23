# How Dati lines up a spy photo with later pictures

Dati has three sets of pictures. The story places have their own pages, the map has one pair of pictures per place, and the daily game uses 60 of the map places. This page explains how each set is made and tested.

## Source pictures

| Picture | Years used | One pixel covers | Source |
|---|---|---|---|
| KH-9 HEXAGON preview | 1979 to 1984 | About 10 m, and about 13 m over Mindanao | USGS, Declassified Satellite Imagery 3 |
| Landsat 4, 5 and 7 | 1988 to 2003 | 30 m | USGS Collection 2, through Microsoft Planetary Computer |
| Sentinel-2 | 2025 and 2026 | 10 m | Copernicus, through Earth Search on AWS |

All pictures use the same map grid (EPSG:32651) with 10 m pixels. A story picture has 1,840 by 1,380 pixels, and a map or game picture has 1,200 by 900.

## Later pictures

`pipeline/fetch_open.py` picks one day and one satellite for each period. `places.json` fixes the days that the stories describe. If the script cannot read a usable picture, it stops with an error.

If one scene does not cover the place, the script adds the scene beside it from the same day. The second scene takes the brightness of the first and fades in where they overlap.

- The script uses only Tier 1 Landsat scenes. Tier 2 scenes can lie kilometres away from their true position.
- The Landsat cloud mask misses some solid cloud. So the script also checks temperature and brightness.
- Fresh volcanic ash looks like cloud to these checks. For Pinatubo, a person picked 26 January 1992.
- A few Landsat pictures have damaged pixels. The script finds them and works out new values from the other colours.

## Story photos

The archive gives four corner positions for each strip of film. They can be off by several kilometres. `pipeline/register.py` corrects them in five steps:

1. Remove the tone steps and thin lines where the scanner joined its tiles.
2. Place the strip on the map grid with the archive's rough corners.
3. Cut a Landsat picture from 1988 to 1996 into patches, and search for each patch in the strip.
4. Keep the matches that lie close to one smooth curve. Repeat the search with a finer step.
5. Bend the strip along that curve.

The strips over Mindanao cover about 375 km each. For those, the script also models how the camera swung from side to side, and it tries several starting positions.

A strip fails if the script keeps fewer than 100 matches. It also fails if the curve folds the ground, or stretches it too much, anywhere in the picture. The build does not publish a place with a failed strip.

`pipeline/merge.py` joins the strips of one place. The satellite had two cameras. One looked forward and one looked back. Where the main photo is as bright as a cloud and the other camera saw darker ground, the script uses the other photo.

The script then evens out haze and raises the contrast. A few dark patches are marks on the film itself, and they stay in the pictures.

## The test of the story photos

The build compares each finished photo with a Landsat picture from 2000 to 2003, which the fit did not use. It searches for small patches of the old photo in that picture. A patch counts only if it has one clear best position.

The typical gap is the middle value of all patches that count. `place.json` holds it for each place. The About page and the [gallery](places.md) show it.

The first search reaches 250 m around each patch. Ground that moved farther drops out of that result, so a second search reaches 1 km. A test checks that the typical gaps of the two searches agree within 10 m.

The test has a limit. It works only where the ground still looks alike 16 or more years later. The share of each picture within 1.5 km of a compared patch runs from 23% at Navotas and Valenzuela to 100% at Santa Cruz, Zambales. The field is `near_share` in `place.json`.

## Game photos

`pipeline/game/` lines up each game photo in the same way, with the place in the middle of the picture.

A fit cannot grade itself, because it drops the matches that disagree. So `pipeline/game/check.py` measures each photo again, from its stated position only. It cuts the photo into nine blocks and searches for each one in a Landsat picture.

The offset is the middle value of the blocks with a clear match. A photo passes only if both of these are true:

- The offset is 100 m or less.
- Three or more blocks lie within 100 m of the middle value.

All 60 photos pass, and the largest offset is 85 m.

Parts of a photo can be farther off than its offset. At Bontoc, in steep mountains, we measured single blocks up to about 300 m away. The camera looked at the slopes at an angle, and a smooth curve cannot follow that.

`pipeline/game_today.py` adds a recent Sentinel-2 picture of the same window. A guess wins within 25 km of the centre.

To rebuild the game, run `align.py` and `render.py` in `pipeline/game/`, then `pipeline/game_today.py`. `render.py` runs the check, and `game_today.py` stops if a photo failed it. A new build can cut slightly different windows.

## Map places

`pipeline/atlas/` tries every town and landmark that a strip of film covers. The names come from GeoNames. A place joins the map only if all of these are true:

- It passes the check of the game photos.
- The cloud measure is 0.17 or less. On the game photos, that matched about a quarter of the picture under cloud.
- At least 15% of the window has the texture of land.
- A recent Sentinel-2 picture shows at least 85% of the window without cloud.
- No more than 60% of the window overlaps the window of another place.
- The old and the recent picture match each other directly. A clear shift of more than 150 m stops the pair.

Large changes on the ground can hide the last match. A checker looks at those pairs, and at each new pair for haze and cloud. `data/atlas/skip.json` lists the places that the checker took out.

If a town fails on one strip, a later run tries up to two more strips. It also starts again from the corrected position of a neighbour. `data/atlas/refusals.json` lists the places that did not pass, with the reason. If the picture of another place shows the town, the search opens that picture.

The 60 game photos are on the map too. `build.py` cuts and checks the old photos. `publish.py` adds the recent pictures and writes the list for the site.

## Limits

- Each picture shows one day. Tides, seasons and floods change what looks like land.
- The free preview is far coarser than the film, so small buildings do not show.
- A change in the pictures does not show its cause.
