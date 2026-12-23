# How Dati lines up a spy photo with today

## Sources

| Picture | Years used | Detail | Source |
|---|---|---|---|
| KH-9 HEXAGON preview | 1979 to 1984 | About 10 m across the strip, and 13 m over Mindanao | USGS, Declassified Satellite Imagery 3 |
| Landsat 5 and 7 | 1988 to 2003 | 30 m | USGS Collection 2, through Microsoft Planetary Computer |
| Sentinel-2 | 2025 and 2026 | 10 m | Copernicus, through Earth Search on AWS |

All pictures of a story place share one grid: EPSG:32651, 10 m pixels, 1,840 by 1,380 pixels.

## Open pictures

`pipeline/fetch_open.py` picks one day and one satellite for each period. It uses only scenes that cover the whole box. If the script cannot read any clear scene, it stops with an error.

If one tile does not cover the box, the script adds the tile beside it. The second tile takes the brightness of the first and fades in across the overlap. This hides the edge between them.

- Landsat scenes must be Tier 1. A Tier 2 scene of Pinatubo sat about 15 km away from its true position.
- The Landsat cloud mask missed some scenes that are solid cloud. So the script also checks temperature and brightness. Cloud tops are colder than 13 °C, and cloud is bright in blue.
- Fresh volcanic ash is also bright in blue. For Pinatubo, a person picked 26 January 1992.
- The 1989 picture of Pinatubo had 202 bad values in its red band, in 32 rows. The script replaces each one with the value that the pixel's green and blue bands call for.
- `places.json` fixes the dates that the stories describe, so that a new build picks the same pictures.

## Spy photos

The archive gives four corner positions for each strip. They can be off by several kilometres. `pipeline/register.py` corrects them in five steps:

1. Remove the tone steps and thin lines where the scanner joined its tiles.
2. Place the strip on the grid with the archive's rough corners.
3. Cut a Landsat picture from 1988 to 1996 into patches, and search for each patch in the strip.
4. Keep the matches that fall near one smooth curve, first at 40 m and then at 10 m.
5. Bend the strip along that curve.

A strip fails if fewer than 100 matches fall near the curve. It also fails if the curve folds or stretches the ground too much anywhere in the picture. One failed strip stops the whole build.

`pipeline/merge.py` joins the strips of one pass. The satellite had two cameras. One looked forward and one looked back. Where a cloud hides the ground in the main photo, the script uses the other camera's photo if it saw the ground. The added part takes the brightness of the main photo around it.

The published photo is cleaned only at the real scanner joins, which sit 725 columns apart. A wider cleaning step also smeared mountain ridges. The script then evens out haze and raises the contrast. Subic gets less contrast than the others, because its hills turned white.

A few dark patches are marks on the film itself, and they stay in the pictures.

## Accuracy

The build compares each finished photo with a Landsat picture from 2000 to 2003, which the fit did not use. A patch counts only if it has one clear best position. `place.json` holds the result for each place, and the About page shows it.

The first search reaches 250 m around each patch. Ground that moved farther drops out of that result, so a second search reaches 1 km. A test checks that the typical gaps of the two searches agree within 10 m.

This check has a limit. It measures only the ground that still looks alike 16 or more years later, and never open water. The share of each picture within 1.5 km of a compared patch runs from 23% at Navotas and Valenzuela to 100% at Santa Cruz, Zambales. The field is `near_share` in `place.json`.

## Game scenes

`pipeline/game/` finds the true centre of each game photo with the same matching step. The Mindanao frames are about 340 km wide, so the script also models how the camera swung from side to side.

A fit cannot grade itself, because it drops the matches that disagree. So `pipeline/game/check.py` measures each photo again. It cuts the photo into nine blocks and searches for each one in a Landsat picture at the stated coordinates. A photo passes if at least three blocks agree and the offset is 100 m or less. All 60 photos pass, and the largest offset is 85 m. In the first version, 11 photos failed this check, and some showed another place.

The offset is the middle value of the blocks that agree, so parts of a photo can be farther off. The worst case is Bontoc, in steep mountains. There, single blocks sit up to about 300 m from a second Landsat picture. The camera looked at the slopes at an angle, and a smooth curve cannot follow that.

`pipeline/game_today.py` adds a recent Sentinel-2 picture of the same spot. A guess wins within 25 km of the centre.

To rebuild the game, run `align.py` and `render.py` in `pipeline/game/`, then `pipeline/game_today.py`. `render.py` runs the check, and `game_today.py` stops if a photo failed it. A new build can cut slightly different windows. The build downloads about 1 GB of open pictures. `candidates.py` can rename the Mindanao spots that `picks.tsv` uses, so run it only to look for new ones.

## Map places

`pipeline/atlas/` does the same work for every town and landmark that a strip covers. The names come from GeoNames. A place joins the map only if all of these are true:

- It passes the check of the game photos. Three or more blocks agree, and the offset is 100 m or less.
- Clouds cover no more than about a quarter of the old photo. The measure is in `screen.py`.
- Land covers at least 15% of the window.
- A recent Sentinel-2 picture shows at least 85% of the window without cloud.
- No more than 60% of the window overlaps the window of another place.
- The two published pictures match each other. The last step compares them directly, and it refuses a pair that is more than 150 m off.

If a town fails on one strip, the script tries up to two more strips. `data/atlas/refusals.json` lists the places that did not pass, with the reason. A town inside the window of another place stays in the search, and the search opens that picture.

`build.py` cuts and checks the old photos. `publish.py` adds the recent pictures and writes the list for the site.

## Limits

- Each picture shows one day. Tide, season and flood change what looks like land.
- The free preview is far coarser than the film. Buildings are not visible as separate shapes.
- A change in the pictures does not show its cause.
