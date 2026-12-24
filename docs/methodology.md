# How Dati lines up an old picture with later pictures

Dati has three sets of pictures. The story places have their own pages. The map has one pair of pictures per place, and the daily game uses 120 of the map places. This page explains how each set is made and tested.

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

The script writes a note beside each picture, with its place, its day and its scenes. If that note is missing, `merge.py` stops, because a download that ended halfway can leave a new picture with an old date. Then run `fetch_open.py` again.

If one scene does not cover the place, the script adds the scene beside it from the same day. The second scene takes the brightness of the first and fades in where they overlap. If the scenes of the clearest day still leave more than 3% of the place empty, the script takes the next clear day.

- For these later pictures, the script uses only Tier 1 Landsat scenes. Tier 2 scenes can lie kilometres away from their true position.
- The Landsat cloud mask misses some solid cloud. So the script also checks temperature and brightness.
- A day without its cloud mask counts as not read. The next run tries it again.
- Fresh volcanic ash looks like cloud to these checks. For Pinatubo, a person picked 26 January 1992.
- A few Landsat pictures have damaged pixels. The script finds them and works out new values from the other colours.

## Story photos

`data/game/frames.json` lists the strips of film with their day, their preview and four corner positions from the archive. The positions can be off by several kilometres. `pipeline/register.py` corrects them in five steps:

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

Each story also gets `split.webp`, a picture of 240 by 180 pixels for the lists of stories. It shows the old picture on the left and the newest one on the right, with the line where it rests on the page. The `rest` field of a story in `stories.json` sets that point. Without it, the line stands just left of the first label. If you change a label or a resting point, run `web_sizes.py` again.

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

The first 60 photos of the game come from `pipeline/game/`. It lines up each one in the same way, with the place in the middle of the picture. The other 60 come from the [map](#photos-of-the-map-that-join-the-game).

A fit cannot grade itself, because it drops the matches that disagree. So `pipeline/game/check.py` measures each photo again, from its stated position only. It cuts the photo into nine blocks and searches for each one in a Landsat picture.

The offset is the middle value of the blocks with a clear match. A photo passes only if both of these are true:

- The offset is 100 m or less.
- Three or more blocks lie within 100 m of the middle value.

All 120 photos pass, and the largest offset is 85 m.

In steep mountains, parts of a photo can be farther off. The camera looked at the slopes at an angle, and a smooth curve cannot follow that.

`pipeline/game_today.py` adds a recent Sentinel-2 picture of the same window. A guess wins within 25 km of the centre.

### The number of a photo never changes

`pipeline/game/picks.tsv` lists the first 60 photos, and each line starts with the number of its photo. The site keeps the order of the days as a list of these numbers, and a player's browser keeps the guesses of each day. So a number that moved to another photo would change finished games. A new photo gets a number that is higher than all others.

A test compares the film photo and the position of each of the first 60 days with a fixed list.

To make the first 60 photos again, run `align.py` and `render.py` in `pipeline/game/`, then `pipeline/game_today.py`. `render.py` runs the check, and `game_today.py` writes nothing if a photo failed it. A new build can cut slightly different windows.

`game_today.py` stops and writes nothing in these cases too:

- The map shows another photo, day or position than the game. If you want that change, add `--new-picks`.
- You fetch some photos only, and another one lacks its recent picture or the note about it.
- The map shows a photo without a recent picture, and the search finds no clear day for it.

With `--new-picks`, the script takes the old photos off the map. Run `pipeline/atlas/publish.py` next to put the new ones on it.

### Photos of the map that join the game

`data/game/from_map.json` lists places of the map for the game. Each row has a number, the id of the place, a label, a hint and a level from 1 to 3. `pipeline/game_from_map.py` adds them. It downloads nothing and does not change a picture.

- The facts of the photo come from the map, which has checked its position in the same way.
- Both pictures move to the folder of the game. The address of a map picture would give the answer away.
- The place stays on the map, with the same name and the same address.
- The script stops if a number is in use, or if a listed place is not on the map. A number stays in use after the map lost its place.
- It also stops if a picture is damaged, or if two photos lie 10 km apart or less.
- If a later step fails, the script puts every file back.

Each of these photos lies more than 10 km from every other photo of the game. The game starts again on 22 April 2027 with its first photo. Publish new photos before that day, because a later one would change days that players have finished.

## Map places

`pipeline/atlas/` tries every town and landmark that a strip of film covers. The names come from GeoNames, in `data/places.json`. A place joins the map only if all of these are true:

- It passes the check of the game photos.
- The cloud measure is 0.17 or less. On the game photos, that matched about a quarter of the picture under cloud.
- At least 15% of the window has the texture of land.
- A recent Sentinel-2 picture shows at least 85% of the window without cloud.
- No more than 60% of the window overlaps the window of another place.
- The old and the recent picture match each other directly. A clear shift of more than 150 m stops the pair.

Large changes on the ground can hide the last match. A checker looks at those pairs, and at each new pair for haze and cloud. `data/atlas/skip.json` lists the places that the checker took out. `data/atlas/seen.json` holds the checker's notes on unclear pairs. A note counts only for the photo, the position and the recent picture that the checker saw. Its value `now` marks that picture. To get the value, run `shasum -a 256` on the recent picture and take the first 16 characters.

If a town fails on one strip, a later run tries up to two more strips. It also starts again from the corrected position of a neighbour. `data/atlas/refusals.json` lists the places that did not pass, with the reason. If the picture of another place shows the town, the search opens that picture. A picture shows a town only if the town's centre lies in it, at least 500 m from the edge.

`data/places.json` has every town and city of the country with its name of today. The kind `area` marks a town whose centre GeoNames does not have. Its position is the middle of its land, so only the search uses it. `old_names` holds names that a town had before, and other spellings. A visitor who types Espiritu finds Banna. After you change this file, run `app/scripts/build-towns.mjs`.

The game photos are on the map too, with the same province as in the game. `build.py` cuts and checks the old photos. `publish.py` adds the recent pictures and writes the list for the site.

A person looks at each new pair before it goes on the map:

1. Run `build.py` and then `publish.py`. The last one fetches the recent pictures and says how many places wait.
2. Run `grade.py`. It draws the waiting pairs on sheets in `tmp/atlas/sheets/`, with the id of the place under each pair.
3. Look at each pair for haze, cloud and a shift.
4. Run `grade.py --keep` with the ids of the good pairs. It writes them to `data/atlas/graded.json`, with a mark of the recent picture.
5. Run `publish.py` again.

`grade.py` keeps only a pair that a sheet showed. If the photo, its position or the recent picture has changed since, it stops. If the recent picture changes after `--keep`, the pair waits for a new look. A page that is on the map keeps its old pictures until then. The first grades do not have the mark, and they stay valid.

A place that has not changed keeps its name and its pictures. `publish.py` makes both pictures again if one of these changes:

- The old photo or its position.
- The day of the recent picture.
- A tone step.

The new pictures and their dates go to the site together. If a step fails, the script puts the old files back.

The pictures of the map can take 112 MB in all. If a publish would go over that limit, it stops and changes nothing. It does not save the published pictures again at a lower quality.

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
