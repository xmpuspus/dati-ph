# How Dati lines up an old picture with later pictures

Dati has three sets of pictures. The story places have their own pages, the map has one pair of pictures per place, and the daily game uses 60 of the map places. This page explains how each set is made and tested.

26 of the 28 story places start with a spy photo. Cebu and Tacloban start with a [Landsat picture from 1973](#the-1973-pictures-of-cebu-and-tacloban).

## Source pictures

| Picture | Years used | One pixel covers | Source |
|---|---|---|---|
| KH-9 HEXAGON preview | 1979 to 1984 | About 10 m, and about 13 m over Mindanao | USGS, Declassified Satellite Imagery 3 |
| Landsat 1, for Cebu and Tacloban | 1973 | 60 to 80 m | USGS Collection 2, public domain, through Microsoft Planetary Computer |
| Landsat 4, 5 and 7 | 1988 to 2003 | 30 m | USGS Collection 2, through Microsoft Planetary Computer |
| Sentinel-2 | 2025 and 2026 | 10 m | Copernicus, through Earth Search on AWS |

All pictures use the same map grid (EPSG:32651). A story picture has 1,840 by 1,380 pixels, and a map or game picture has 1,200 by 900.

One pixel covers 10 m, so a story picture covers 18.4 by 13.8 km. A place can set its own `pixel_m` in `places.json`. Cebu and Mactan has pixels of 20 m, and its picture covers 36.8 by 27.6 km.

## Later pictures

`pipeline/fetch_open.py` picks one day and one satellite for each period. `places.json` fixes the days that the stories describe. If the script cannot read a usable picture, it stops with an error. The next build uses a picture on disk again if its place, size and pinned day are still the same. For a period without a pinned day, new search dates also start a new download.

If one scene does not cover the place, the script adds the scene beside it from the same day. The second scene takes the brightness of the first and fades in where they overlap.

- For these later pictures, the script uses only Tier 1 Landsat scenes. Tier 2 scenes can lie kilometres away from their true position.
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

A strip that reaches only the rim of the picture gives too few matches. For two places, `places.json` sets a helper box beside the picture that holds more of the strip. The script fits the strip there, and then moves the result into the picture.

A strip fails if the script keeps fewer than 100 matches. It also fails if the curve folds the ground, or stretches it too much, anywhere in the picture. The build does not publish a place with a failed strip.

`pipeline/merge.py` joins the strips of one place. The satellite had two cameras. One looked forward and one looked back. Where the main photo is as bright as a cloud, another photo from the same day can show darker ground. There, the script uses the other photo.

The script then evens out haze and raises the contrast. A few dark patches are marks on the film itself, and they stay in the pictures.

`merge.py` also changes the colours of some later pictures:

- If the land in the newest picture is dark, the script lightens that picture. Dark sea does not count.
- For Cebu and Tacloban, the script lightens the pictures from 1989 to 2001 in the same way. Bright clouds in them leave the land dark.
- If a tenth or more of a later picture is magenta, the script takes that cast off.

`pipeline/web_sizes.py` makes the small copies. A phone gets each story picture at 1,000 pixels wide. Each story and each map place also gets a preview for shared links. The preview shows the past on the left and today on the right. For Cebu and Tacloban, the label on the left also says Landsat.

`pipeline/build_places.sh` runs all these steps for the story places. If a place fails, the script builds the others and lists the failed one.

## The 1973 pictures of Cebu and Tacloban

The free previews of the spy photos are blank in the Visayas. So these two places start with a Landsat 1 picture. The day is 26 January 1973 for Cebu and 25 January 1973 for Tacloban.

The `mss` field of a place in `places.json` holds the scene. `pipeline/old_landsat.py` makes the picture in four steps:

1. Read the green, red and infrared bands of the scene. The archive stores them in pixels of 60 m.
2. Mend the thin red lines that a faulty detector left. A line jumps in the red band alone. Each bad pixel gets the mean of the nearest good rows above and below it.
3. Lay the bands on the map grid of the place.
4. Mix the bands into a colour picture. The satellite did not record blue light, so the colours are not natural. Plants look green, and water looks dark.

The archive already places these scenes on the map, so the script does not bend them. Both are Tier 2 scenes, which can lie far off. The test below shows a typical gap of 20 m at Cebu and 22 m at Tacloban.

If the archive does not have the scene, the script stops with an error. It also stops if the scene covers less than 97% of the place. Otherwise, `merge.py` uses the finished picture in place of the strips. If the place has moved since then, `merge.py` stops until you run `old_landsat.py` again. It checks the later pictures in the same way, and then you run `fetch_open.py` again.

Each measurement of the satellite covered about 80 m of ground, so streets do not show.

## The test of the old story pictures

The build compares each finished old picture with a Landsat picture from 2000 to 2003, which the fit did not use. It searches for small patches of the old picture in that one. A patch counts only if it has one clear best position.

The typical gap is the middle value of all patches that count. `place.json` holds it for each place. The About page and the [gallery](places.md) show it.

The first search reaches 250 m around each patch. Ground that moved farther drops out of that result, so a second search reaches 1 km. The searches count in pixels, so each distance in this section doubles for Cebu and Mactan. The limits below stay the same.

`merge.py` does not write a place to the site if one of these is true:

- The typical gap is more than 50 m.
- The typical gaps of the two searches differ by more than 10 m.
- The spy photo or the 1973 picture covers less than 99% of the place.

The test has a limit. It works only where the ground still looks alike 16 or more years later. The share of each picture within 1.5 km of a compared patch runs from 23% at Navotas and Valenzuela to 100% at Santa Cruz, Zambales. The field is `near_share` in `place.json`.

## Game photos

`pipeline/game/` lines up each game photo in the same way, with the place in the middle of the picture.

A fit cannot grade itself, because it drops the matches that disagree. So `pipeline/game/check.py` measures each photo again, from its stated position only. It cuts the photo into nine blocks and searches for each one in a Landsat picture.

The offset is the middle value of the blocks with a clear match. A photo passes only if both of these are true:

- The offset is 100 m or less.
- Three or more blocks lie within 100 m of the middle value.

All 60 photos pass, and the largest offset is 85 m.

In steep mountains, parts of a photo can be farther off. The camera looked at the slopes at an angle, and a smooth curve cannot follow that.

`pipeline/game_today.py` adds a recent Sentinel-2 picture of the same window. A guess wins within 25 km of the centre.

To rebuild the game, run `align.py` and `render.py` in `pipeline/game/`, then `pipeline/game_today.py`. `render.py` runs the check, and `game_today.py` writes nothing if a photo failed it. A new build can cut slightly different windows.

`game_today.py` also stops if the map shows a photo that the game has dropped or replaced. If you changed the picks, add `--new-picks`. The script then takes the old photos off the map. Run `pipeline/atlas/publish.py` next to put the new ones on it.

## Map places

`pipeline/atlas/` tries every town and landmark that a strip of film covers. The names come from GeoNames. A place joins the map only if all of these are true:

- It passes the check of the game photos.
- The cloud measure is 0.17 or less. On the game photos, that matched about a quarter of the picture under cloud.
- At least 15% of the window has the texture of land.
- A recent Sentinel-2 picture shows at least 85% of the window without cloud.
- No more than 60% of the window overlaps the window of another place.
- The old and the recent picture match each other directly. A clear shift of more than 150 m stops the pair.

Large changes on the ground can hide the last match. A checker looks at those pairs, and at each new pair for haze and cloud. `data/atlas/skip.json` lists the places that the checker took out. `data/atlas/seen.json` holds the checker's notes on unclear pairs. A note counts only for the photo and the position that the checker saw.

If a town fails on one strip, a later run tries up to two more strips. It also starts again from the corrected position of a neighbour. `data/atlas/refusals.json` lists the places that did not pass, with the reason. If the picture of another place shows the town, the search opens that picture.

The 60 game photos are on the map too. `build.py` cuts and checks the old photos. `publish.py` adds the recent pictures and writes the list for the site.

A place that has not changed keeps its name and its pictures. `publish.py` makes both pictures again if one of these changes:

- The old photo or its position.
- The day of the recent picture.
- A tone step.

The new pictures and their dates go to the site together. If a step fails, the script puts the old files back.

A new copy of the repository can publish the map from four lists that git tracks:

- `app/public/atlas/index.json` holds the photo, the position and the dates of each place.
- `data/atlas/drawn.json` holds what the pictures of each place come from.
- `data/atlas/graded.json` holds the windows that a checker kept.
- `data/atlas/candidates.json` holds the point where each search started.

`publish.py --check` lists the places that a publish would lose, with the reason. After a publish, run `pipeline/web_sizes.py`.

## Limits

- Each picture shows one day. Tides, seasons and floods change what looks like land.
- The free preview is far coarser than the film, so small buildings do not show.
- The 1973 pictures of Cebu and Tacloban are coarser still, so streets do not show.
- A change in the pictures does not show its cause.
