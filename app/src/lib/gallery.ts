import type { Place, Story } from "../types";
import { longDate } from "./dates";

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
    const check = place.check_2001!;
    const checked = picture(place, "2001").date;
    return `## ${story.title}

<table>
<tr><th width="50%">${place.name}, ${then.date}</th><th width="50%">${place.name}, ${now.date}</th></tr>
<tr><td>${then.image}</td><td>${now.image}</td></tr>
</table>

${story.limits}

The spy photo sits about ${check.median_m} metres from a picture of ${checked}. About ${Math.round(check.near_share * 100)}% of the picture lies within 1.5 km of a spot that we measured.

Sources: ${story.sources.map((s) => `[${s.name}](${s.url})`).join(", ")}.
`;
  });
  return `# ${stories.length} places with a story, then and now

Each place has its own page on the site, with more years and labels on the picture.

${parts.join("\n")}`;
}
