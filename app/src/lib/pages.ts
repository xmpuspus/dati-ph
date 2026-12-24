import type { Place, Story } from "../types";
import { alsoShown, type Entry } from "./atlas";
import { sourceLine, startsWithLandsat } from "./captions";
import { longDate } from "./dates";
import { TRIES } from "./game";

/** What a chat app or a search engine shows for one page. `source` says what the pictures are, after the text. */
export type Card = { path: string; title: string; heading: string; text: string; source?: string; image: string };

export const HOME = { path: "/", image: "/og.jpg", title: "Dati: the Philippines, before" };

export const MAP: Card = {
  path: "/map",
  image: "/og.jpg",
  title: "Map of old spy photos | Dati",
  heading: "Find your town in an old spy photo",
  text: "Type the name of a town in the Philippines. Compare a US spy satellite photo from 1979 to 1984 with a recent picture.",
};

export const GAME: Card = {
  path: "/saan-ito",
  image: "/og.jpg",
  title: "Saan ito? Guess the place from a spy photo",
  heading: "Saan ito? Guess the place from a spy photo",
  text: `Each day has one old photo of the Philippines from space. You have ${TRIES} tries to find the place on the map.`,
};

export const ABOUT: Card = {
  path: "/about",
  image: "/og.jpg",
  title: "How Dati lines up the old photos",
  heading: "How Dati lines up the old photos",
  text: "Where the old pictures come from, how we line them up with a modern map, and how far off they still are.",
};

export const MISSING: Card = {
  path: "/404",
  image: "/og.jpg",
  title: "This page does not exist | Dati",
  heading: "This page does not exist",
  text: "Compare US spy satellite photos of the Philippines from 1979 to 1984 with recent pictures.",
};

export const placeTitle = (p: Place) => `${p.name}, then and now | Dati`;
export const entryTitle = (e: Entry) => `${e.name}, ${e.province}, then and now | Dati`;

const storyCard = (place: Place, story: Story): Card => ({
  path: `/${place.id}`,
  image: `/share/${place.id}.jpg`,
  title: placeTitle(place),
  heading: story.title,
  text: story.lead,
  source: startsWithLandsat(place) ? sourceLine({ left: place.stops[0]!, right: place.stops.at(-1)! }) : undefined,
});

const entryCard = (e: Entry): Card => ({
  path: `/map/${e.id}`,
  image: `/share/${e.id}.jpg`,
  title: entryTitle(e),
  heading: `${e.name}, ${e.province}, in ${e.date.slice(0, 4)} and today`,
  text: `Compare a US spy satellite photo from ${longDate(e.date)} with a picture from ${longDate(e.today.date)}.${
    alsoShown(e) && ` The picture also shows ${alsoShown(e)}.`
  }`,
});

export const storiesCard = (count: number): Card => ({
  path: "/stories",
  image: "/og.jpg",
  title: `All ${count} stories | Dati`,
  heading: `${count} places in the Philippines, then and now`,
  text: "Volcanoes, rivers, dams, coasts, cities, airports and mines. Each story compares old and new satellite pictures of one place.",
});

const storyCards = (places: Place[], stories: Story[]) =>
  stories.map((s) => storyCard(places.find((p) => p.id === s.id)!, s));

/** The pages that other sites can show in a frame. */
export const embedCards = (places: Place[], stories: Story[], entries: Entry[]): Card[] =>
  [...storyCards(places, stories), ...entries.map(entryCard)].map((card) => ({ ...card, path: `/embed${card.path}` }));

/** Lists every page that search engines can keep, except the home page. */
export const allCards = (places: Place[], stories: Story[], entries: Entry[]): Card[] => [
  ...storyCards(places, stories),
  storiesCard(stories.length),
  MAP,
  ...entries.map(entryCard),
  GAME,
  ABOUT,
];

const CODES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (s: string) => s.replace(/[&<>"']/g, (c) => CODES[c]!);

/** Checks the public address of the site. A wrong one would put broken links in every shared page. */
export function siteAddress(raw?: string): string | undefined {
  if (!raw) return undefined;
  const url = /^https?:\/\//.test(raw) && URL.canParse(raw) ? new URL(raw) : null;
  // The message does not repeat the value, because it can hold a password and the build log stays.
  if (!url || url.username || url.password)
    throw new Error("SITE_URL must be an http or https address without a password, for example https://dati.example");
  return url.origin;
}

/** Adds the tags that need a full address. Without the address of the site, the page goes without them. */
export function addAddress(html: string, card: Pick<Card, "path" | "image" | "source">, site?: string): string {
  if (!site) return html;
  const { path, image, source } = card;
  const url = escape(new URL(path, site).href);
  const picture = escape(new URL(image, site).href);
  const tags = [
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${picture}" />`,
    `<meta name="twitter:image" content="${picture}" />`,
    ...(source ? ['property="og:image:alt"', 'name="twitter:image:alt"'] : []).map(
      (tag) => `<meta ${tag} content="${escape(source!)}" />`,
    ),
  ];
  return html.replace("</head>", () => `${tags.map((t) => `  ${t}\n  `).join("")}</head>`);
}

/** Puts the text of one page into the tags of index.html. A tag that is not there stops the build. */
export function writeText(html: string, { title, heading, text, source }: Card): string {
  const full = source ? `${text} ${source}` : text;
  const values = {
    description: full,
    "og:title": heading,
    // This one repeats the lead of a story word for word. The preview picture and its own text name Landsat.
    "og:description": text,
    "twitter:title": heading,
    "twitter:description": full,
  };
  const tags = Object.entries(values).map(
    ([name, value]) => [new RegExp(`(<meta\\s+(?:name|property)="${name}"\\s+content=")[^"]*`), value] as const,
  );
  return [[/(<title>)[^<]*/, title] as const, ...tags].reduce((page, [tag, value]) => {
    if (!tag.test(page)) throw new Error(`index.html has no tag that matches ${tag}`);
    return page.replace(tag, (_, start: string) => start + escape(value));
  }, html);
}

/** Asks search engines not to keep a page. */
export const noIndex = (html: string) =>
  html.replace("</head>", '  <meta name="robots" content="noindex" />\n  </head>');

/** The page for an unknown address. */
export const missingPage = (html: string) => noIndex(writeText(html, MISSING));

export const siteMap = (paths: string[], site: string) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `  <url><loc>${escape(new URL(path, site).href)}</loc></url>`).join("\n")}
</urlset>
`;

export const robots = (site?: string) =>
  `User-agent: *\nAllow: /\n${site ? `\nSitemap: ${new URL("/sitemap.xml", site).href}\n` : ""}`;
