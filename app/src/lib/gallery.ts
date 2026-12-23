import type { Place, Story } from "../types";
import { startsWithLandsat } from "./captions";
import { longDate } from "./dates";

/** Every other place starts with a spy photo, so the text beside the date names Landsat. */
const landsat = (place: Place) => (startsWithLandsat(place) ? " (Landsat)" : "");

const picture = (place: Place, id: string) => {
  const stop = place.stops.find((s) => s.id === id)!;
  const text = `${place.name} from space on ${longDate(stop.date)}`;
  return { date: longDate(stop.date), image: `<img src="../app/public/scenes/${place.id}/${stop.file}" alt="${text}">` };
};

/** The text of docs/places.md. A test keeps the file equal to the data of the site. */
export function placesPage(places: Place[], stories: Story[]): string {
  const parts = stories.map((story) => {
    const place = places.find((p) => p.id === story.id)!;
    const [then, now] = [picture(place, story.left ?? "then"), picture(place, "now")];
    return `## ${story.title}

<table>
<tr><th width="50%">${place.name}, ${then.date}${landsat(place)}</th><th width="50%">${place.name}, ${now.date}</th></tr>
<tr><td>${then.image}</td><td>${now.image}</td></tr>
</table>

${story.limits}

Sources: ${story.sources.map((s) => `[${s.name}](${s.url})`).join(", ")}.
`;
  });
  const rows = stories.map((story) => {
    const place = places.find((p) => p.id === story.id)!;
    const { median_m, near_share } = place.check_2001!;
    const [old, later] = [picture(place, "then").date, picture(place, "2001").date];
    return `| ${place.name} | ${old}${landsat(place)} | ${later} | ${median_m} m | ${Math.round(near_share * 100)}% |`;
  });
  return `# ${stories.length} places with a story, then and now

Each place has its own page on the site, with more years and labels on the picture. The [table](#how-far-off-each-old-picture-is) at the end shows how well each old picture fits.

${places.filter((p) => !startsWithLandsat(p)).length} places use spy photos from 1979 to 1984. The free previews of those photos are blank in the Visayas, so Cebu and Tacloban use Landsat pictures from 1973.

${parts.join("\n")}
## How far off each old picture is

We compared each old picture with a later one that we did not use to line it up. The last column shows how much of the picture lies within 1.5 km of a spot that we measured. For Cebu and Mactan, which shows a wider area, that distance is 3 km.

| Place | Old picture | Compared with | Typical error | Near a measured spot |
|---|---|---|---:|---:|
${rows.join("\n")}
`;
}
